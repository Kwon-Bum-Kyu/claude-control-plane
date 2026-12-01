# CLAUDE.md

이 파일은 Claude Code (claude.ai/code) 가 이 저장소의 코드를 다룰 때 참고하는 안내서다.

## 핵심 목표

Claude Control Plane (CCP) 은 Claude 를 메인 컨트롤 플레인으로 두고 Antigravity CLI (`agy`) 와 Codex CLI 를 서브에이전트로 위임 호출하는 Claude Code 플러그인이다. 플러그인 본체는 `plugins/ccp/`, 마켓플레이스 루트는 `.claude-plugin/marketplace.json` 이며 Node.js 20.19 이상(22 계열은 22.7 이상)이 필요하다. 훅과 감사 스크립트가 `.js` 확장자로 ESM 을 쓰므로 모듈 자동 감지가 있는 버전이어야 한다.

풀려는 문제는 하나다. 큰 컨텍스트(코드베이스·로그·문서)를 Claude 혼자 처리하면 메인 세션의 토큰이 빠르게 소진된다. 그래서 그 작업을 외부 CLI 에 위임하고, 메인 세션에는 500자 이하의 요약과 결과 파일 경로만 돌려주어 메인 컨텍스트의 토큰 누적을 격리한다. 설계 판단은 전부 이 격리를 지키는 쪽으로 내린다.

- 위임 결과는 JSON envelope 한 장으로만 돌아온다. CLI 의 원본 출력은 디스크에 남기고 메인 컨텍스트에는 올리지 않는다.
- 위임이 실패해도 조용히 Claude 로 재시도하지 않는다. envelope 의 `recovery` 값을 보고 사용자가 다음 행동을 고른다.
- 훅은 추천만 하고 실행하지 않는다. `/compact` 도 위임도 자동으로 돌리지 않는다.
- 새 CLI 를 붙일 때 코어는 바뀌지 않는다. 어댑터 파일 하나로 끝나야 한다.

## 아키텍처 구조

### 위임 경로: 슬래시 → 서브에이전트 → companion → envelope

`/ccp:antigravity-rescue` 와 `/ccp:codex-rescue` 는 각각 `plugins/ccp/agents/<cli>-rescue.md` 서브에이전트를 통해 실행된다. 서브에이전트는 Bash 만 허용된 얇은 전달자로, 정해진 단일 명령 (`node "${CLAUDE_PLUGIN_ROOT}/scripts/<cli>-companion.mjs" rescue ...`) 만 실행하고, companion 이 돌려준 envelope 을 해석·재시도·fallback 없이 그대로 반환한다. 이 격리가 플러그인의 존재 이유이므로, 서브에이전트에 Read 같은 도구를 추가하거나 companion 외의 Bash 실행을 허용하는 변경은 하지 않는다.

`/ccp:role` 은 같은 방식으로 `agents/role-rescue.md` 서브에이전트를 거쳐 `node "${CLAUDE_PLUGIN_ROOT}/scripts/role-companion.mjs" rescue <역할> ...` 하나만 실행한다. 명령 뒤 첫 단어가 역할 이름이고 그 뒤 전체가 과제이다. 서브에이전트 정의의 과제 전달 블록은 `codex-rescue.md` 의 것과 역할 이름을 반영한 두 문장만 다르며, 테스트가 이를 확인한다.

`status`·`result`·`setup`·`audit` 커맨드는 서브에이전트 없이 슬래시 핸들러가 스크립트를 직접 호출한다. 역할 job 의 조회는 `/ccp:role-status`·`/ccp:role-result` 이고 취소 커맨드는 없어 `role-companion.mjs cancel <job_id>` 를 직접 실행한다.

### companion 코어와 어댑터의 경계

```
scripts/companion.mjs <cli>            <cli> 를 adapters/<cli>.mjs 로 해석하는 일만 한다
scripts/<cli>-companion.mjs            어댑터를 고정한 얇은 별칭. settings.json 허용 패턴과 문서 참조를 유지하려고 남아 있다
scripts/core/runtime.mjs               모든 부수효과 (stdout·exit·파일·spawn) 와 작업 디스패치. CLI 이름을 알지 못한다
scripts/core/{args,jobs,process,paths,envelope,errors,budget,mcp,orphan,outcome}.mjs
scripts/adapters/{antigravity,claude,codex}.mjs   순수 값만 반환하는 CLI 선언 (인자 구성·결과 파싱·토큰 계산·에러 카탈로그)
scripts/role-companion.mjs             역할 계층의 공개 진입점. 설정 파일을 읽는 유일한 곳이다
scripts/role/{config,adapters,target,fanout}.mjs   역할 계층. 코어 밖에 있다
```

어댑터 계약은 정확히 55개의 리프 키로 동결되어 있고, `runtime.mjs#assertAdapter` 가 미지의 키와 필수 키 누락을 거부한다. `contract-test.mjs` 가 mock 어댑터로 "코어 무변경 확장" 을 증명하므로, 계약에 키를 더하는 변경은 모든 내장 어댑터·`runtime.mjs` 의 `CONTRACT` 상수·계약 테스트를 함께 고쳐야 한다. 코어는 `buildArgs` 에 job 디렉터리(`jobDir`, 기록을 남기지 않는 포그라운드는 null)와 실제 적용되는 `timeoutMs` 도 넘긴다.

envelope 은 `plugins/ccp/schemas/envelope.schema.json` 이 SSOT 이다 (`summary` 500자 이하, `result_path`, `tokens`, `exit_code`, `details.mode`. 에러는 `error.{code,message,action,recovery}`). 요약이 한도를 넘으면 core 가 문장 경계에서 자르고 `summary_truncated: true` 를 표시하며, 전문은 `result_path` 에 남는다. 에러 코드는 `CCP-<카테고리>-<NNN>` 형식으로, `core/errors.mjs` 의 공통 카탈로그와 어댑터의 `errors` 를 병합해 쓴다.

job 경로는 `core/paths.mjs` 가 결정한다. 우선순위는 `CCP_JOBS_DIR` → `CLAUDE_PROJECT_DIR` → `CLAUDE_PROJECT_ROOT` → 호출자 힌트 → `process.cwd()` 이며, 플러그인의 물리 설치 위치 (`CLAUDE_PLUGIN_ROOT`) 는 job 경로 계산에 쓰지 않는다. 마켓플레이스 설치본은 캐시 디렉터리라서 갱신 시 사라질 수 있기 때문이다. 산출물은 `_workspace/_jobs/<uuid>/` 에, 감사 리포트는 `_workspace/_audits/` 에 쓰인다.

### 역할 계층: 코어 밖에서 역할 하나를 어댑터 하나와 인자로 풀어 코어에 넘긴다

역할은 `ccp.json` 에 이름을 붙인 러너와 옵션의 묶음이고 `/ccp:role <역할> <과제>` 로 호출한다. 역할 계층은 코어를 바꾸지 않고 `scripts/role/` 과 `role-companion.mjs` 에만 있다. 역할을 "어댑터 + 인자 + 진입 옵션" 으로 해석한 뒤 모든 companion 이 쓰는 코어 `run()` 에 넘긴다.

- `role-companion.mjs` 가 공개 진입점이며 설정 파일을 읽는 유일한 곳이다. `status`·`result`·`cancel` 은 설정을 읽지 않고 job 기록의 `mode` 가 어댑터를 고른다. 역할 오류는 `CCP-ROLE-001`~`005` 로 이 파일의 카탈로그가 공통 카탈로그에 병합된다.
- `role/config.mjs`: 설정 파일을 읽어 검증·병합하고 역할을 해석한다. CLI 이름이나 권한 값을 알지 못한다.
- `role/adapters.mjs`: 내장 어댑터를 불러오고, 역할 키를 그 어댑터가 선언한 플래그로 나누며, 선언 러너와 다중 대상용 합성 어댑터를 만들고, 접수 시점의 스냅숏을 만든다.
- `role/target.mjs`: 내부 진입점. 스냅숏만 받아 코어를 실행하고 설정 파일을 읽지 않는다. 백그라운드 작업자와 다중 대상 집계기가 부른다.
- `role/fanout.mjs`: 다중 대상 집계기. 대상마다 `target.mjs` 를 병렬로 실행해 자식 envelope 을 모아 한 줄로 출력하며 재시도하지도 대상을 판정하지도 않는다.

설정 파일은 전역 `~/.claude/ccp.json` 과 프로젝트 `<프로젝트 루트>/.claude/ccp.json`(프로젝트 루트는 `CLAUDE_PROJECT_DIR` → `CLAUDE_PROJECT_ROOT` → 현재 작업 디렉터리)이다. `roles` 는 역할 이름 단위로 합치며 같은 이름이면 프로젝트의 정의가 전역 정의 전체를 대신한다. `runners`(선언 러너)는 전역 파일에만 둘 수 있고 프로젝트 파일에 있으면 `CCP-ROLE-003` 이다. 프로젝트 파일의 역할은 `sandbox` 키를 가질 수 없고(다중 대상의 각 대상도 같다) 있으면 `CCP-ROLE-002` 로 거부한다. 저장소에 들어 있는 설정이 권한 상승을 정하지 못하게 하려는 규칙이며, 이 판정은 `role/config.mjs` 가 돌려주는 역할의 출처로만 한다. 내부 진입점(`role/target.mjs`, `role/fanout.mjs`)은 해석된 러너 정의를 받아 전역 설정 검사 없이 실행하므로 `settings.json` 허용 패턴에 올리지 않는다. 올리는 것은 `role-companion.mjs *` 뿐이다.

다중 대상 역할(`targets`, 2~8개)은 합성 어댑터 `fanout` 하나로 코어에 접수되므로 코어에는 job 하나로 보이고, 대상마다의 job 은 `target.mjs` 가 따로 기록한다. 일부 대상만 실패하면 성공 envelope 이고 모든 대상이 실패해야 `CCP-ROLE-004` 이다. 자식 envelope 의 recovery `fallback_claude` 는 부모의 대상 목록에 `user_action_required` 로 바꿔 싣는다. 새 오류 코드와 envelope 의 `details.mode` 값(`claude`·`runner`·`fanout`)은 스키마와 카탈로그에 있다.

### 라우터: classify 하나를 세 소비자가 공유한다

`scripts/lib/router.mjs#classify` 가 3-way (claude / antigravity / codex) 결정의 유일한 구현이다. 4축 우선순위는 사용자 명시 → 입력 크기 → 키워드 → 보수적 fallback (Claude) 이고, 키워드 사전은 영어가 주, 한국어가 보조이며 `magic-keywords.mjs` 가 코드 블록 안의 키워드와 정보성 문맥을 걸러 오탐을 줄인다.

- `hooks/router-suggest.js` (UserPromptSubmit): 결정을 `[CCP-ROUTER-001]` 시스템 리마인더로 주입만 한다. 헤드리스 자동화가 의심되는 키워드가 있으면 `[CCP-META-WARN]` 을 덧붙인다.
- `scripts/lib/router-decide.mjs`: `agents/router.md` 와 테스트가 쓰는 결정적 CLI 진입점. `plugin.json#config.auto_routing` (기본 false) 이 켜진 canonical 세션에서만 자동 위임하며, 헤드리스 여부는 `CI`·`CLAUDE_CODE_NONINTERACTIVE`·`CLAUDE_CODE_ENTRYPOINT` 환경 변수의 OR 로 판정한다 (`stdin.isTTY` 는 훅 자식 프로세스에서 항상 null 이라 쓰지 않는다).
- `tests/router/*`: 회귀 데이터셋. 키워드 사전을 바꾸면 `router-eval.mjs` 가 오분류 0건을 유지해야 한다.

### 훅 (`plugins/ccp/hooks/hooks.json`)

SessionStart `boot-check.js` (Node 버전과, 설치된 CLI(`adapters/` 의 모든 어댑터, 즉 antigravity·claude·codex) 의 버전·인증을 어댑터 선언으로 사전 점검. 설치되지 않은 CLI 는 하나도 없을 때만 안내하고 codex 인증은 확인하지 않는다. CLI 마다 5초, 훅 전체 15초 상한), UserPromptSubmit `router-suggest.js`, SubagentStop `rescue-finalize.js` (job 을 맡은 프로세스가 종료됐는데 running 으로 남은 job 과, pid 가 없는 job 중 그 job 의 타임아웃에 유예 5분을 더한 시간이 지난 running job 을 failed 로 정리. 맡은 프로세스는 백그라운드 job 이면 작업 프로세스, antigravity 포그라운드 job 이면 companion 이다. 판정은 `core/orphan.mjs` 에 있고 `status` 서브커맨드도 조회 전에 같은 판정을 쓴다). 컨텍스트 사용량 경고 훅은 두지 않는다. Claude Code 가 자체 경고와 statusline 사용량 표시를 제공하고, 창 크기(200K/1M) 를 훅이 알 수 없어 중복 구현이 어긋나기 때문이다. 세 훅 모두 Claude Code 의 JSON stdin 계약을 쓰고, 실패해도 사용자 흐름을 막지 않는다.

### 커맨드 네임스페이스와 문서 대칭

커맨드 파일의 stem 이 곧 커맨드 이름이다 (`commands/audit.md` → `/ccp:audit`). 네임스페이스는 `/ccp:*` 하나이며, 대상 CLI 는 `antigravity-`·`claude-`·`codex-` 접두사로 구분하고 역할 기능은 `role-` 접두사를 쓴다. 문서는 한국어가 원본이다. `docs/ko/` 가 원본이고 `docs/en/` 은 같은 파일명의 영어 번역본이며, `README.md`(한국어)와 `README.en.md`(영어)도 같은 관계이므로, 한쪽을 고치면 다른 쪽도 맞춘다.

### 차용 코드의 출처 표기

`core/{args,jobs,process,runtime}.mjs` 와 `adapters/codex.mjs` 는 codex-plugin-cc (Apache-2.0) 코드를 포함하며, 파일 선두 주석에 상류 파일·커밋·수정 내역을 선언한다. `scripts/harness-audit.js` 는 everything-claude-code (MIT), `scripts/lib/magic-keywords.mjs` 는 oh-my-claudecode (MIT) 차용이다. 이 파일들을 편집할 때 선두 주석을 지우지 않고, 새 차용을 추가하면 `LICENSES/` 에 원문을 넣는다.

## 주요 명령어

`package.json` 이 없다. 모든 스크립트는 저장소 루트에서 `node` 로 직접 실행하며, 외부 npm 의존성 없이 Node 내장 모듈만 쓴다 (ESM `.mjs`).

### 클론 직후 1회

```bash
node tools/repo-guard.mjs bootstrap   # .githooks/ 를 core.hooksPath 로 등록한다
```

### 테스트 (CI 와 동일. 실제 CLI·네트워크 없이 전부 스텁으로 실행된다)

```bash
node tests/router/router-eval.mjs                  # 3-way 분류기 75케이스. 오분류 0건이어야 통과
node tests/router/router-suggest-test.mjs          # router-suggest 훅 21시나리오. 오분류 0건이어야 통과
node tests/companion/contract-test.mjs             # 어댑터 계약 94항목 (55키 동결, mock 어댑터와 실제 companion 이 실제 core 를 구동)
node tests/companion/golden/diff.mjs --cli all     # 골든 envelope 26시나리오/49 run. diff 0 이어야 통과
node tests/companion/truncation-probe.mjs          # 요약 절단 계약 30항목
node tests/agents/rescue-timeout-instructions-test.mjs   # rescue 서브에이전트 정의의 필수 지시 88항목
node tests/agents/rescue-forwarding-instructions-test.mjs   # rescue 커맨드·서브에이전트 정의의 과제 전달 지시 160항목
node tests/hooks/rescue-finalize-test.mjs                   # SubagentStop 고아 job 정리 훅 43항목 (임시 job 디렉터리, 실제 프로세스로 생존 판정, status 와 같은 판정인지 교차 확인)
node tests/companion/failure-paths-test.mjs        # 실행 결과 판정 77항목 (큰 출력·시간 초과·실행 불가·판독 실패를 실제 companion 으로 구동, 포그라운드와 백그라운드 기록 대조. 약 1분)
node tests/hooks/boot-check-test.mjs               # SessionStart 점검 훅 15항목 (HOME·PATH 격리, 스텁 CLI)
node tests/companion/golden/diff-capture-failure-test.mjs   # 골든 비교가 capture 실패 원인을 출력하는지 3항목
node tests/companion/role-test.mjs                 # 역할 계층 134시나리오/2266항목 (임시 HOME·스텁 CLI 로 role-companion 부터 core 까지 구동, 문서와 구현의 사실 일치 포함. 한 파일만은 --file <이름>)
```

- 골든 diff 를 CLI 하나만 돌리려면 `--cli codex` 또는 `--cli antigravity` 를 쓰고, 차이의 상세는 `--verbose` 로 본다. 스크립트 안의 개별 케이스만 골라 실행하는 옵션은 없다.
- companion 의 출력 동작을 의도적으로 바꾼 경우에만 `node tests/companion/golden/capture.mjs` 로 기준선 (`tests/companion/golden/baseline/companion-baseline.json`) 을 다시 캡처하고, 갱신된 시나리오가 의도한 변경과 일치하는지 diff 로 대조한다.

### 문법 검사와 배포 경계 가드 (CI 와 동일. push 전에 로컬에서 먼저 돌린다)

```bash
for f in $(find plugins/ccp/scripts -name '*.mjs') $(find plugins/ccp/hooks -name '*.js') plugins/ccp/scripts/harness-audit.js; do node --check "$f" || echo "FAIL $f"; done
node tools/repo-guard.mjs ignore-coverage   # .gitignore 규칙과 추적 집합이 일치하는지
node tools/repo-guard.mjs content           # 호스트 경로·비밀·개인정보가 없는지
node tools/repo-guard.mjs public-surface    # 공개 표면에 유지보수자 전용 식별자가 없는지
```

### 플러그인 스크립트 직접 실행

```bash
node plugins/ccp/scripts/companion.mjs <antigravity|claude|codex> <setup|rescue|status|result|cancel|preflight> [...]
node plugins/ccp/scripts/antigravity-companion.mjs rescue --task "<task>" [--background]   # CLI 를 고정한 얇은 별칭
node plugins/ccp/scripts/role-companion.mjs rescue <role> [--background] -- "<task>"          # 역할 계층의 공개 진입점. status·result·cancel <job_id> 도 받는다
node plugins/ccp/scripts/lib/router-decide.mjs --prompt "<text>"                            # 라우팅 결정을 envelope 으로 출력
node plugins/ccp/scripts/harness-audit.js --format json [--since YYYY-MM-DD]                # /ccp:audit 의 본체. job 이 없는 트리에서는 점수를 낼 수 없다
```

### 커밋

이 저장소는 공개 레포 하나라서 추적되는 파일은 push 하는 순간 공개된다. 커밋 메시지는 Conventional Commits 형식의 한국어 제목 한 줄로 쓴다. `commit-msg` 훅과 CI 가 메시지 안의 Claude Code 세션 URL 과 세션 식별자 트레일러, 커밋 SHA, 신원 트레일러 밖의 이메일 주소를 거부하므로 넣지 않는다. `pre-push` 훅은 원격이 공개 레포일 때 `main` 과 태그 외의 ref push 를 거부하고(포크로 가는 push 는 제한하지 않는다), `git push --all` 은 쓰지 않는다.
