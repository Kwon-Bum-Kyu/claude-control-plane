# 아키텍처

CCP는 다섯 개 원칙과 하나의 envelope 스키마로 구성됩니다. 이 문서에서는 원칙, 실제 위임 경로, companion 코어와 어댑터의 경계, 역할 계층, 에러 코드와 envelope 검증 체계, job 경로 해석, 훅과 서브에이전트, 차용 코드 출처를 설명합니다. envelope의 정확한 키 목록과 전체 에러 코드 표는 각각 [슬래시 커맨드](./slash-commands.md)와 [문제 해결](./troubleshooting.md) 문서를 참고하시기 바랍니다.

## 원칙

### 요약과 경로만 반환

CCP는 위임 결과로 짧은 요약과 결과 파일 경로만 메인 세션에 반환합니다. 요약이 일정 길이를 넘으면 문장 경계를 우선해 자동으로 잘리고, 잘렸다는 사실이 envelope에 표시됩니다. 위임에 사용한 CLI의 원문 응답은 요약에 포함하지 않습니다. 결과 파일을 디스크에 남긴 경우에는 그 경로를 `result_path`로 함께 반환합니다. codex의 포그라운드 실행은 요약이 잘리지 않으면 결과 파일을 남기지 않으며, 이때 `result_path`는 `null`입니다. 정확한 글자 수 상한과 절단 규칙은 [슬래시 커맨드](./slash-commands.md) 문서의 응답 envelope 절에 있습니다.

### 서브에이전트 격리

네 서브에이전트(`antigravity-rescue`, `codex-rescue`, `role-rescue`, `router`)는 모두 같은 네 가지 규칙을 따릅니다. 파일을 직접 열람하지 않으며, 정해진 명령이 표준출력에 남긴 envelope을 원문 그대로 상위 호출자에게 반환합니다. 또한 그 내용을 독자적으로 판단하지 않고, 실패해도 재시도하거나 다른 수단으로 대체하지 않습니다. 코드와 프롬프트에서는 이 규율을 subagent isolation principle 이라고 합니다. 구체적인 도구 권한과 실행 명령은 아래 '위임 경로'와 '서브에이전트' 절에 있습니다.

### 자동 fallback 금지

위임이 실패해도 CCP는 조용히 Claude나 다른 CLI로 다시 시도하지 않습니다. 대신 에러 envelope의 `recovery` 값과 `action` 문구로 다음 조치를 안내합니다. 사용자가 명시적으로 다시 호출해야 합니다. 훅도 같은 규율에 따라 슬래시 커맨드만 추천하며 대신 실행하지 않습니다. 코드와 프롬프트에서는 이 규율을 no-automatic-fallback principle 이라고 합니다. `recovery` 값의 구체적인 뜻은 아래 'envelope과 에러 코드 체계' 절에 있습니다.

### 훅은 추천만

세 개 훅은 모두 사용자 입력을 대신 처리하지 않습니다. 세션 시작, 프롬프트 제출, 서브에이전트 종료 시점에 안내나 표식을 덧붙일 뿐, 슬래시 위임을 대신 실행하지 않습니다. 자세한 목록은 아래 '훅' 절에 있습니다.

### CLI 하나에 어댑터 하나

Antigravity, Claude, Codex는 각각 하나의 어댑터 파일(`adapters/antigravity.mjs`, `adapters/claude.mjs`, `adapters/codex.mjs`)로 선언합니다. 새 CLI를 추가할 때는 새 어댑터 파일만 작성하고 공유 코어 파일은 수정하지 않습니다. 어댑터와 코어의 정확한 경계는 아래 'companion 코어와 어댑터' 절에 있습니다.

## 위임 경로

`/ccp:antigravity-rescue`와 `/ccp:codex-rescue`는 각각 이름이 같은 서브에이전트(`antigravity-rescue`, `codex-rescue`)를 거쳐 실행됩니다. 두 서브에이전트는 `tools:["Bash"]`, `disallowedTools:["mcp__*"]`, `model:haiku`, `background:false`로 선언되어 있습니다. 각 서브에이전트가 실행하는 명령은 하나로 고정되어 있습니다.

- `antigravity-rescue`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/antigravity-companion.mjs" rescue --task "<task>" [--background] [--max-tokens N] [--files <glob>] [--timeout-ms N] [--fallback-claude] [--mcp NAME[,NAME...]] [--sandbox] [--cwd DIR]`
- `codex-rescue`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/codex-companion.mjs" rescue [--background] [--model NAME] [--effort low|medium|high] [--sandbox MODE] [--cwd DIR] [--timeout-ms N] [--fallback-claude] [--mcp NAME[,NAME...]] -- "<task>"`

서브에이전트는 이 명령이 표준출력에 남긴 envelope을 그대로 상위 호출자에게 반환합니다. 내용을 해석하거나 재시도하지 않습니다.

두 슬래시 커맨드는 메인 Claude에게 Agent 도구로 같은 이름의 서브에이전트를 호출하고, 사용자의 원래 요청을 바꿔 말하거나 요약하지 않고 그대로 `prompt`로 넘기라고 지시합니다. 메인 Claude는 요청에 직접 답하지 않고 companion을 직접 실행하지도 않습니다. 서브에이전트는 받은 과제를 자신에게 하는 말이 아니라 companion에 넘길 데이터로 다룹니다. 과제가 질문이나 지시처럼 읽혀도 답하지 않고, 줄이거나 고치지 않은 채 명령의 과제 자리에 넣습니다.

두 서브에이전트는 이 명령을 Bash 도구의 `timeout` 매개변수를 600000으로 지정해 실행합니다. 포그라운드 호출에 사용자가 `--timeout-ms`를 주지 않았으면 `rescue` 바로 뒤에 `--timeout-ms 540000`을 붙여, CLI가 시간 안에 끝나지 않을 때 Bash `timeout`(600000)보다 먼저 companion이 `CCP-TIMEOUT-001` envelope을 돌려주게 합니다. Bash가 명령을 백그라운드로 넘겼다는 안내를 돌려주면 그 안내를 그대로 반환하고 companion을 다시 실행하지 않습니다.

`/ccp:role`은 같은 구조로 `role-rescue` 서브에이전트를 거쳐 명령 하나만 실행합니다: `node "${CLAUDE_PLUGIN_ROOT}/scripts/role-companion.mjs" rescue <role> [--timeout-ms N] [--background] [--model NAME] [--cwd DIR] -- "<task>"`. 서브에이전트가 받는 프롬프트의 첫 단어가 역할 이름이고 그 뒤 전체가 과제입니다. 서브에이전트는 역할 이름을 고르거나 고치지 않으며, 정의되지 않은 역할이면 companion이 돌려주는 에러 envelope을 그대로 반환합니다. Bash `timeout` 600000과 포그라운드의 `--timeout-ms 540000`은 위 두 서브에이전트와 같고, `--timeout-ms`는 `rescue`가 아니라 역할 이름 바로 뒤에 붙습니다. 역할 계층의 구조는 아래 '역할 계층' 절에 있습니다.

CCP의 서브에이전트는 위 셋과 `router`를 합쳐 네 개뿐입니다. `/ccp:antigravity-status`, `/ccp:antigravity-result`, `/ccp:antigravity-setup`, `/ccp:claude-setup`, `/ccp:codex-status`, `/ccp:codex-result`, `/ccp:codex-setup`, `/ccp:role-status`, `/ccp:role-result`, `/ccp:audit`는 이 목록에 없으므로, 슬래시 커맨드가 서브에이전트를 거치지 않고 companion 스크립트나 감사 스크립트를 직접 실행합니다.

`router` 서브에이전트는 `tools`·`disallowedTools` 구성이 다른 서브에이전트와 같되 `Task` 도구까지 명시적으로 차단합니다. 사용자 프롬프트 제출 시 어떤 조건에서 `router-suggest.js` 훅이 판단을 이 서브에이전트에게 넘기는지는 아래 '훅' 절에 있습니다. 위임이 이 서브에이전트로 넘어가면 `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/router-decide.mjs" --prompt "<user prompt verbatim>" [--auto-routing on|off] [--no-auto-route]` 하나만 실행하고 그 결과 envelope을 그대로 반환합니다. 결정 축과 판단 근거는 [라우터](./router.md) 문서가 다룹니다.

companion은 슬래시 커맨드나 서브에이전트를 거치지 않고 직접 실행할 수도 있습니다. `node plugins/ccp/scripts/companion.mjs <antigravity|claude|codex> <subcommand> [...args]` 형태로 CLI 이름을 첫 인자로 주거나, CLI를 고정한 별칭 스크립트(`antigravity-companion.mjs`, `codex-companion.mjs`)를 바로 실행합니다. `companion.mjs`는 첫 인자로 받은 CLI 이름에 따라 어댑터 파일(`adapters/<CLI 이름>.mjs`)을 선택하는 일만 합니다. 역할은 `role-companion.mjs`로 실행하며, 이 진입점은 아래 '역할 계층' 절에서 설명합니다.

## companion 코어와 어댑터

companion은 공유 코어와 CLI 별 어댑터로 나뉩니다. 코어는 여러 파일로 구성됩니다.

- `core/paths.mjs`: job 경로를 해석합니다.
- `core/envelope.mjs`: envelope을 만들고 자체 검증하며 exit code를 정합니다.
- `core/errors.mjs`: 공유 에러 카탈로그와 어댑터 카탈로그를 병합합니다.
- `core/jobs.mjs`: job 메타데이터를 읽고 쓰며 세션 범위로 걸러냅니다.
- `core/args.mjs`: 플래그를 파싱합니다.
- `core/mcp.mjs`: rescue의 `--mcp` 값을 검사하고, 어댑터가 읽어 낸 MCP 서버 목록과 대조해 안내 문구를 만듭니다.
- `core/orphan.mjs`: 더 이상 끝날 수 없는 `running` job을 판정해 `failed`로 기록합니다. `SubagentStop` 훅과 status 서브커맨드가 같은 구현을 씁니다.
- `core/outcome.mjs`: 위임 CLI 실행 한 번을 시간 초과, 실행 실패, 결과 판독 실패, 성공 중 하나로 판정하고 실패 job 기록의 모양을 정합니다. 포그라운드와 백그라운드가 같은 구현을 씁니다.
- `core/runtime.mjs`: 서브커맨드별 처리와 백그라운드 작업 실행을 담당합니다.

내장 어댑터 셋(`adapters/antigravity.mjs`, `adapters/claude.mjs`, `adapters/codex.mjs`)은 각 CLI에 고유한 값을 선언합니다. 지원 플래그와 거부 플래그, 명령줄을 만드는 함수(`buildArgs`), CLI 출력을 읽는 함수(`parseResult`), MCP 서버 목록을 조회하는 인자와 그 목록을 읽고 조치 명령을 만드는 함수(`mcp`), 타임아웃, 에러 카탈로그, 바이너리 경로 환경 변수 등입니다. 코어는 이 선언 값을 읽어 실행을 조율합니다. 어댑터가 값을 선언하지 않으면 코어의 안전한 기본값을 사용합니다. `buildArgs`는 프롬프트와 모델 같은 값에 더해, 이번 실행의 job 디렉터리(`jobDir`. 포그라운드가 job 기록을 남기지 않으면 `null`)와 실제로 적용되는 시간 제한(`timeoutMs`)도 받습니다.

이 대체가 실제로 작동하는 사례는 job_id 형식 검증입니다. 어댑터가 `validateJobId`를 선언했는지에 따라 갈립니다. antigravity는 UUID v4 정규식으로 실제 형식을 검사하지만, codex는 이 함수를 선언하지 않아 코어가 값이 있으면 통과로 대체합니다. codex의 job_id는 형식 검증이 없다는 뜻입니다.

내장 어댑터가 선언해야 하는 필드 구성은 `tests/companion/contract-test.mjs`가 매 실행마다 검사합니다. 코어가 어댑터 미선언 필드를 요구하거나 어댑터가 코어에 없는 필드를 추가하면 테스트가 실패합니다.

코어는 어댑터의 `supports.flags` 선언표로 인자를 분류하고, 선언하지 않은 플래그는 서브커맨드를 처리하기 전에 `CCP-INVALID-001`로 거부합니다. 어댑터의 거부 플래그(`rejectFlags`) 검사가 먼저 실행되므로, 전용 안내가 있는 플래그는 그 안내로 거부됩니다. 거부 문구와 지원 플래그 목록은 코어가 선언표에서 만들고, CLI 이름은 어댑터의 `id`에서만 얻습니다.

rescue에 `--mcp`를 주면 코어는 `--fallback-claude` 처리 직후, 인증 확인과 포그라운드·백그라운드 분기보다 먼저 MCP 사전 확인을 한 번 실행합니다. 어댑터가 선언한 `mcp.listArgs`로 대상 CLI의 등록 목록을 조회하고, `mcp.parseList`가 돌려준 서버 이름과 활성 여부만으로 선언된 이름을 대조합니다. 미등록, 비활성, 목록 판독 실패는 모두 `CCP-MCP-001` 하나로 중단하고, 어느 경우인지는 `details.mcp`로 구분합니다. 사용자가 실행할 명령은 어댑터의 `mcp.installCommand`가 만든 자리표시자 명령이며, 코어는 이 명령을 실행하지 않습니다. 조회 원문은 인증 헤더 같은 비밀을 담을 수 있어 `mcp.parseList`에만 넘기고 로그, job 디렉터리, envelope 어디에도 남기지 않습니다. 이 확인은 job 디렉터리를 만들기 전에 끝나므로, 확인에 실패한 호출은 디스크에 산출물을 남기지 않습니다.

## 역할 계층

역할 계층은 `ccp.json`에 적은 역할 이름을 어댑터와 명령줄로 바꿔 같은 코어 `run()`에 넘기는 층입니다. 코어와 어댑터 계약은 바꾸지 않습니다. 설정 파일의 형식과 역할 키는 [역할 설정](./roles.md) 문서가 다룹니다.

- `scripts/role-companion.mjs`: 공개 진입점이며 설정 파일을 읽는 유일한 프로세스입니다. 역할 이름을 검사하고 설정을 읽어 역할을 해석한 뒤 코어의 `run()`을 호출하고, 역할 오류를 에러 envelope으로 바꿉니다. `rescue <role> [flags] -- "<task>"`와 `status|result|cancel <job_id>`를 받습니다.
- `scripts/role/config.mjs`: 전역 파일(`~/.claude/ccp.json`)과 프로젝트 파일(`<프로젝트>/.claude/ccp.json`)을 읽어 병합하고 역할을 해석합니다.
- `scripts/role/adapters.mjs`: 해석된 역할을 스냅숏(JSON)으로 만들고, 스냅숏에서 어댑터를 얻습니다. 내장 러너는 어댑터 파일을 불러오고, 선언한 러너와 다중 대상 역할은 코어의 어댑터 검사를 그대로 통과하는 어댑터를 합성합니다.
- `scripts/role/target.mjs`: 내부 진입점입니다. `--snapshot <json>`으로 어댑터를 복원해 `run()`을 호출하며, 설정 파일은 읽지 않습니다. 선언한 러너와 다중 대상 역할의 백그라운드 워커, 집계기가 띄우는 대상별 자식 프로세스가 이 진입점을 씁니다.
- `scripts/role/fanout.mjs`: 내부 진입점입니다. 다중 대상 역할의 집계기이며, 대상마다 `target.mjs` 자식을 병렬로 실행하고 자식 envelope을 모아 JSON 한 줄로 출력합니다. 이 출력을 다중 대상 어댑터의 `parseResult`가 envelope 한 장으로 합칩니다.

Bash 허용 목록에는 `role-companion.mjs`만 올리고, `role/target.mjs`와 `role/fanout.mjs`는 올리지 않습니다. 내부 진입점은 해석된 러너 정의를 명령줄로 받아 전역 설정 검사 없이 그대로 실행하므로, 허용 목록에 올리면 임의의 실행 파일 호출을 허용하게 되기 때문입니다.

역할은 접수할 때 한 번 해석됩니다. 내장 러너의 백그라운드 워커는 `companion.mjs <러너> task-worker <job_id>`로, 선언한 러너와 다중 대상 역할의 워커는 `role/target.mjs --snapshot <json> task-worker <job_id>`로 시작되므로, 워커는 접수 시점의 역할 값으로 실행되고 설정 파일을 다시 읽지 않습니다. `status`, `result`, `cancel`도 설정 파일을 읽지 않습니다. job 기록의 `mode`가 내장 어댑터 이름이면 그 어댑터를, `fanout`이면 다중 대상 어댑터를, 그 밖이면 그 이름의 선언한 러너 어댑터를 씁니다.

`details.mode`는 내장 러너에서는 러너 이름(`antigravity`, `claude`, `codex`)이고, 선언한 러너에서는 `runner`, 다중 대상 역할에서는 `fanout`입니다. 스키마의 열거에 `claude`, `runner`, `fanout`이 추가되었으며 전체 값은 [슬래시 커맨드](./slash-commands.md) 문서의 표에 있습니다.

## envelope과 에러 코드 체계

envelope 스키마는 JSON Schema draft-2020-12(https://json-schema.org/draft/2020-12/schema)를 따르고, 스키마 파일은 `plugins/ccp/schemas/envelope.schema.json`이며 그 `$id` 값은 `https://raw.githubusercontent.com/Kwon-Bum-Kyu/claude-control-plane/main/plugins/ccp/schemas/envelope.schema.json`입니다. envelope이 어떤 키를 갖는지, `details.mode`가 어떤 값을 갖는지는 [슬래시 커맨드](./slash-commands.md) 문서의 응답 envelope 절을 참고하십시오.

에러 코드 형식은 `CCP-<카테고리>-<NNN>`입니다. 코드 전체를 훑으면 `INVALID`, `JOB`, `TIMEOUT`, `SETUP`, `OAUTH`, `AG`, `CODEX`, `ROUTER`, `COMPACT`, `API`, `AUDIT`, `MCP`, `ROLE`, `RUNNER`, `CLAUDE` 카테고리가 관찰됩니다.

내장 어댑터는 공유 에러 카탈로그를 상속한 뒤 자신의 카탈로그로 병합합니다. 역할 계층의 오류 코드(`CCP-ROLE-*`, `CCP-RUNNER-*`)도 같은 규칙으로 공유 카탈로그와 합쳐집니다. 병합 규칙은 `{ ...공유 카탈로그, ...어댑터 카탈로그 }`이고, 키가 겹치면 어댑터 쪽 문구가 항상 이깁니다. 공유 카탈로그 중 `CCP-MCP-001`(MCP 사전 확인)은 어느 어댑터도 재정의하지 않습니다. 이 코드의 `message`와 `action`은 호출 지점에서 상태별 문구로 채워집니다.

`recovery` 값의 뜻은 다음과 같습니다. `retry`는 같은 요청을 그대로 다시 시도하면 해결될 수 있다는 뜻입니다. `abort`는 재시도로 해결되지 않으니 사용자가 다른 조치를 해야 한다는 뜻입니다. `fallback_claude`는 그 CLI 위임을 포기하고 `--fallback-claude`로 메인 Claude에게 넘기라는 뜻입니다. `user_action_required`는 사용자가 입력이나 설정을 고친 뒤 다시 실행해야 한다는 뜻이며, 현재는 `router-decide.mjs`가 입력이 없을 때 이 값을 씁니다. 스키마에서 유효한 `recovery` enum은 이 네 값입니다.

알려진 편차가 몇 가지 있습니다. antigravity의 `CCP-OAUTH-001`과 `CCP-AG-002`는 `recovery` 값으로 스키마 enum 밖의 `fallback`을 씁니다(유효한 값은 `fallback_claude`입니다). antigravity의 `details.mode`도 일부 실행형태에서 스키마 enum 밖의 값을 갖습니다. 백그라운드 접수 응답에서는 CLI 이름이 아니라 실행형태를 가리키는 `background`를 쓰고, `--fallback-claude` 호출 응답에서는 `fallback_claude`를 씁니다. `setup`, `preflight`, `status` 응답에는 `details` 안에 `mode` 키 자체가 없습니다. envelope 자체 검증기는 이 편차들을 모두 허용 목록으로 명시해 두었으므로 실패로 처리하지 않습니다. 또 다른 편차로, 에러 `details`를 담는 위치도 두 어댑터가 다릅니다. antigravity는 `error` 객체 안에 `details`를 중첩하고, codex는 `details`를 envelope 최상위에 둡니다. 스키마에 `additionalProperties` 제약이 없어 이 차이는 검증기가 잡아내지 못합니다.

모든 companion은 envelope을 표준출력에 쓰기 직전에 자체 검증합니다. 환경 변수 `CCP_ENVELOPE_STRICT`를 `1`로 설정하면 검증 실패 시 예외를 던지고, 설정하지 않으면(기본값) 표준에러에 경고만 남기고 그대로 진행합니다.

## job 경로 해석

job이 저장되는 디렉터리(`JOBS_DIR`)는 다섯 단계 우선순위를 따릅니다. 절대 경로 환경 변수 `CCP_JOBS_DIR`이 있으면 나머지 전부를 무시하고 이 값을 씁니다. 없으면 `CLAUDE_PROJECT_DIR`을 보고, 그마저 없으면 `CLAUDE_PROJECT_ROOT`를 봅니다. 둘 다 없으면 호출자가 넘긴 힌트(예: `SubagentStop` 훅이 stdin으로 받은 `cwd`)를 쓰고, 그마저 없으면 마지막 폴백으로 `process.cwd()`를 씁니다. 마지막 값은 항상 존재합니다.

`PLUGIN_ROOT`(플러그인 자체가 설치된 물리 경로)는 이 우선순위와 무관합니다. `CLAUDE_PLUGIN_ROOT` 환경 변수가 있으면 그 값을, 없으면 코드 파일 기준 두 단계 위 디렉터리를 씁니다. 마켓플레이스로 설치된 플러그인은 갱신될 때 이 디렉터리가 사라질 수 있으므로 job 경로 계산에는 쓰지 않습니다.

`/ccp:audit`도 이제 companion과 같은 경로 해석 순서를 씁니다. 감사 보고서는 `JOBS_DIR`의 형제 디렉터리인 `_workspace/_audits/` 아래에 저장됩니다.

CLI 별로 남기는 산출물의 구성도 다릅니다. antigravity는 포그라운드로 실행해도 항상 job 기록을 남깁니다. `_workspace/_jobs/<uuid>/` 아래에 `meta.json`, `agy.log`, `result.md`가 생깁니다. Claude 러너와 선언한 러너, 다중 대상 역할은 antigravity처럼 포그라운드로 실행해도 `_workspace/_jobs/<uuid>/` 아래에 `meta.json`과 `result.md`를 남깁니다. codex는 백그라운드로 실행할 때만 `_workspace/_jobs/<uuid>/` 아래에 `meta.json`, `result.txt`를 남깁니다. 백그라운드로 실행하면 두 CLI 모두 같은 디렉터리에 `stdout.log`와 `stderr.log`가 추가로 생깁니다. codex의 포그라운드 실행은 원칙적으로 기록을 남기지 않지만, 요약이 잘렸을 때는 예외적으로 `meta.json` 없이 `result.txt`만 있는 임시 디렉터리가 생깁니다. 이 디렉터리의 수명을 관리하는 주체가 없어 계속 쌓입니다. 이는 알려진 제약입니다.

CLI 실행이 끝나 companion이나 워커가 결과를 적은 job 기록(`meta.json`)은 antigravity 포그라운드와 두 CLI의 백그라운드 모두 `exit_code`와 `duration_ms`를 남깁니다. 취소된 job과 고아로 정리된 job은 해당하지 않습니다. 실패하면 `error.code`와 `error.stderr_head`를 남기고, CLI를 실행하지 못했거나 출력이 표준출력·표준에러 합계 256 MiB를 넘었으면 `error.spawn_code`도 함께 남깁니다.

job 산출물 경로는 내장 어댑터 모두 `JOBS_DIR` 기준의 절대 경로(`pathStyle:'absolute'`)로 노출됩니다. 저장소 상대 경로로 노출하는 분기(`'repo-relative'`)도 코드에 남아 있지만 현재 어느 어댑터도 선언하지 않아 사용되지 않습니다.

## 훅

CCP는 세 개의 훅을 등록합니다. `UserPromptSubmit` 에는 `router-suggest.js`, `SubagentStop` 에는 `rescue-finalize.js`, `SessionStart` 에는 `boot-check.js`가 등록되어 있습니다. 컨텍스트 사용량 경고는 Claude Code가 자체 제공하므로 CCP는 별도 훅을 두지 않습니다.

- `boot-check.js`(`SessionStart`): Node.js 버전과, 설치된 CLI의 버전·인증을 어댑터 선언으로 미리 점검합니다. 설치되지 않은 CLI는 안내하지 않고, 지원 CLI가 하나도 없을 때만 setup 커맨드(`/ccp:antigravity-setup`, `/ccp:claude-setup`, `/ccp:codex-setup`)를 한 줄로 안내합니다. CLI마다 버전 확인에 5초 상한을 두고(넘으면 확인하지 못한 것으로 보고 안내하지 않습니다), 훅 전체는 `hooks.json`의 `timeout` 15초가 상한이므로, CLI 셋이 모두 응답하지 않으면 5초씩 기다리는 시간이 이 상한에 걸려 점검이 중간에 끊길 수 있습니다. 어댑터 파일을 추가하면 훅을 고치지 않아도 점검 대상이 됩니다. codex 인증은 확인 명령을 실행해야 알 수 있어 세션 시작 때 확인하지 않고, setup과 rescue가 확인합니다. claude는 `ANTHROPIC_API_KEY` 환경 변수나 Claude 설정 디렉터리(`CLAUDE_CONFIG_DIR`, 기본 `~/.claude`) 중 하나가 있으면 로그인된 것으로 보고, 확인 명령은 실행하지 않습니다. 문제를 찾으면 안내만 하고, 문제가 없으면 아무 것도 하지 않습니다. 이 점검은 세션 시작을 막지 않습니다.
- `router-suggest.js`(`UserPromptSubmit`): 라우팅 판단을 `[CCP-ROUTER-001]` 추천으로 주입합니다. `auto_routing`이 켜져 있고 세션이 canonical로 판정되면, 또는 판단이 애초에 `claude`이면 아무 것도 주입하지 않습니다. 앞의 경우에는 그 판단을 `router` 서브에이전트에게 넘깁니다. 헤드리스 자동화가 의심되는 프롬프트에는 `[CCP-META-WARN]` 안내를 덧붙입니다.
- `rescue-finalize.js`(`SubagentStop`): 상태가 `running`으로 남아 있지만 더 이상 끝날 수 없는 job을 찾아 `failed`로 기록하고 `CCP-TIMEOUT-001`을 남깁니다. job을 맡은 프로세스의 pid가 기록된 job은 그 프로세스가 종료됐을 때 정리하고, 프로세스가 살아 있으면 얼마나 오래 걸리든 건드리지 않습니다. 백그라운드 job은 작업 프로세스의 pid를, antigravity 포그라운드 job은 CLI를 기다리는 companion 프로세스의 pid를 기록합니다. pid가 없는 job(pid를 기록하기 전에 만들어진 기록)은 시작 후 그 job의 타임아웃에 유예 5분을 더한 시간이 지났을 때 정리합니다. 예를 들어 슬래시 커맨드로 실행한 포그라운드 호출은 타임아웃이 540000ms이므로 14분 뒤입니다. 정리할 때는 원래 기록에 있던 상태 키(`state`, `status`)만 바꿉니다. 판정과 기록은 `core/orphan.mjs`에 있고, status 서브커맨드도 job을 조회하기 전에 같은 규칙으로 그 job 하나를 정리합니다. 훅이 이 모듈을 불러오지 못하면 어떤 기록도 바꾸지 않습니다.

세 훅은 실패를 조용히 처리합니다. stdin이 JSON 형식이 아니거나 처리 중 예외가 발생하면 빈 객체를 표준출력에 쓰고 종료합니다. 사용자의 입력 흐름은 막지 않습니다.

## 서브에이전트

CCP의 서브에이전트는 네 개뿐입니다: `antigravity-rescue`, `codex-rescue`, `role-rescue`, `router`. 넷 다 `tools:["Bash"]`, `model:haiku`, `background:false`이고 `disallowedTools`에 `mcp__*`를 포함합니다. `router`는 여기에 더해 `Task` 도구도 명시적으로 차단합니다.

네 서브에이전트는 위임 경로 절에 적힌 명령 하나만 실행합니다. 원칙 절의 '서브에이전트 격리'에 설명한 네 가지 규칙도 따릅니다.

## 차용 코드

CCP는 두 오픈소스 프로젝트의 코드를 차용합니다.

Apache-2.0으로 차용된 파일 5개는 모두 openai/codex-plugin-cc(업스트림 커밋 `8e873d6f40511aa7d8081623d0b66804b7301de6`, release/v1.0.4)에서 왔고, 파일 선두에 출처를 밝히는 주석이 있습니다.

| 파일 | 상류 | 라이선스 |
|------|------|---------|
| `plugins/ccp/scripts/core/args.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/args.mjs` | Apache-2.0 |
| `plugins/ccp/scripts/core/jobs.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/state.mjs`, `tracked-jobs.mjs` | Apache-2.0 |
| `plugins/ccp/scripts/core/process.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/process.mjs` | Apache-2.0 |
| `plugins/ccp/scripts/core/runtime.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/job-control.mjs` | Apache-2.0 |
| `plugins/ccp/scripts/adapters/codex.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/args.mjs`(`buildArgs` 함수만) | Apache-2.0 |
| `plugins/ccp/scripts/adapters/antigravity.mjs` | 없음(CCP 자체 코드) | 해당 없음 |
| `plugins/ccp/scripts/adapters/claude.mjs` | 없음(CCP 자체 코드) | 해당 없음 |
| `plugins/ccp/scripts/harness-audit.js` | everything-claude-code의 `harness-audit.js` 포트 | MIT |
| `plugins/ccp/scripts/lib/magic-keywords.mjs` | oh-my-claudecode | MIT |

`LICENSES/` 디렉터리에는 각 상류의 라이선스 원문 4개(`codex-plugin-cc-Apache-2.0.txt`, `codex-plugin-cc-NOTICE.txt`, `everything-claude-code-MIT.txt`, `oh-my-claudecode-MIT.txt`)가 들어 있습니다. 라이선스 조건과 부기 문단 원문은 저장소의 `LICENSE` 파일과 [CONTRIBUTING](../../CONTRIBUTING.md) 문서를 참고하십시오.

## 다음 문서

- [README](../../README.md)
- [시작하기](./getting-started.md)
- [슬래시 커맨드](./slash-commands.md)
- [역할 설정](./roles.md)
- [라우터](./router.md)
- [문제 해결](./troubleshooting.md)
