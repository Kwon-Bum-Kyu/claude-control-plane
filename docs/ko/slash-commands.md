# 슬래시 커맨드

이 문서는 CCP가 제공하는 슬래시 커맨드, 역할 커맨드, rescue 플래그, companion 직접 실행, `/ccp:audit`, 응답 envelope의 형태를 다룹니다. 설치와 인증 절차는 [시작하기](./getting-started.md) 문서를, 슬래시 없는 프롬프트의 라우팅 방식은 [라우터](./router.md) 문서를 참고하십시오.

## 커맨드 목록

CCP는 `/ccp:` 네임스페이스 아래 13개 슬래시 커맨드를 제공합니다. 각 커맨드 파일의 stem이 곧 커맨드 이름입니다. 예를 들어 `antigravity-rescue.md` 파일은 `/ccp:antigravity-rescue` 커맨드가 됩니다.

| 커맨드 | 설명 | 인자 |
|---|---|---|
| `/ccp:antigravity-rescue` | Antigravity CLI(agy)에 대용량 요약·분석 작업을 위임해 메인 Claude 컨텍스트의 토큰 사용을 줄입니다. | `<task> [--background] [--max-tokens N] [--files <glob>] [--timeout-ms N] [--fallback-claude] [--mcp NAME[,NAME...]] [--sandbox] [--cwd DIR]` |
| `/ccp:antigravity-status` | `--background`로 만든 Antigravity job의 현재 상태를 확인합니다. | `<job_id>` |
| `/ccp:antigravity-result` | 완료된 Antigravity 백그라운드 job의 결과를 가져옵니다. | `<job_id>` |
| `/ccp:antigravity-setup` | Antigravity CLI(agy)의 설치와 인증 상태를 확인하고, 실패하면 설치나 재인증 안내를 보여줍니다. | 없음 |
| `/ccp:claude-setup` | Claude Code CLI(`claude`)의 설치와 로그인 상태를 확인하고, 실패하면 설치나 재인증 안내를 보여줍니다. | 없음 |
| `/ccp:codex-rescue` | 코드 리뷰, 버그 조사, diff 분석처럼 Codex가 강점을 갖는 작업을 위임해 메인 Claude 컨텍스트의 토큰 사용을 줄입니다. | `<task> [--background] [--model NAME] [--effort low\|medium\|high] [--sandbox MODE] [--cwd DIR] [--timeout-ms N] [--fallback-claude] [--mcp NAME[,NAME...]]` |
| `/ccp:codex-status` | `--background`로 만든 Codex job의 현재 상태를 확인합니다. | `<job_id>` |
| `/ccp:codex-result` | 완료된 Codex 백그라운드 job의 결과를 가져옵니다. | `<job_id>` |
| `/ccp:codex-setup` | Codex CLI의 설치와 OAuth 인증 상태를 확인하고, 실패하면 설치나 재인증 안내를 보여줍니다. | `""`(인자 없음) |
| `/ccp:role` | `ccp.json`에 정의한 역할이 가리키는 러너(또는 여러 러너)에 작업을 위임해 메인 Claude 컨텍스트의 토큰 사용을 줄입니다. 역할 설정은 [역할 설정](./roles.md) 문서를 참고하십시오. | `<role> <task> [--background] [--model NAME] [--cwd DIR] [--timeout-ms N]` |
| `/ccp:role-status` | `/ccp:role`을 `--background`로 실행해 만든 job의 현재 상태를 확인합니다. | `<job_id>` |
| `/ccp:role-result` | 완료된 `/ccp:role` 백그라운드 job의 결과를 가져옵니다. | `<job_id>` |
| `/ccp:audit` | ecc의 harness-audit.js를 포팅한 커맨드로, CCP job 기록을 8개 카테고리로 채점하고 보고서를 작성합니다. | `"[--since YYYY-MM-DD] [--format md\|json]"` |

## rescue 플래그

`/ccp:antigravity-rescue`와 `/ccp:codex-rescue`가 받는 플래그는 다음과 같습니다. 대부분의 플래그는 한쪽 CLI에만 실제 효과가 있습니다.

| 플래그 | Antigravity 동작 | Codex 동작 | 기본값 |
|---|---|---|---|
| `--background` | bool 플래그입니다. 참이면 `runBackground`를, 아니면 `runForeground`를 호출합니다(두 CLI가 공유하는 core 로직입니다). | 동일합니다. | false |
| `--fallback-claude` | bool 플래그입니다. 참이면 companion 호출을 건너뛰고 `mode: "fallback_claude"` 성공 envelope을 즉시 반환합니다. | 같은 흐름을 타지만 `details.mode`는 서브커맨드와 무관하게 항상 `codex`입니다. | false |
| `--mcp NAME[,NAME...]` | 문자열입니다. 위임 직전에 `agy mcp list`로 등록 목록을 한 번 조회해, 적은 MCP 서버가 모두 등록되어 있고 활성 상태인지 확인합니다. 하나라도 미등록이거나 비활성이거나 목록을 읽지 못하면 `CCP-MCP-001`로 중단합니다. 값은 공백 뒤에 적습니다(`--mcp a,b`처럼). | 같은 흐름이며 조회 명령만 `codex mcp list --json`입니다. | 없음(주지 않으면 확인하지 않습니다) |
| `--sandbox` | 값 없는 bool 플래그입니다. 존재하면 agy 호출에 값 없이 `--sandbox`만 덧붙입니다. | 문자열 열거형입니다(`read-only`, `workspace-write`, `danger-full-access`). 빈 값이나 불리언으로 주면 `read-only`로 정규화되어 `-s <mode>`로 전달됩니다. | Antigravity는 끄면 붙지 않습니다. Codex는 `read-only`입니다. |
| `--max-tokens N` | 정수입니다. 프롬프트 뒤에 "(Answer within N tokens if possible)" 힌트를 덧붙이는 소프트 제약이며, agy 자체 플래그는 아닙니다. | 선언하지 않습니다. 주면 `CCP-INVALID-001`로 거부합니다. | 4000(Antigravity 전용) |
| `--timeout-ms N` | 정수입니다. 포그라운드 실행과 백그라운드 워커 모두 이 값을 타임아웃으로 씁니다(두 CLI가 공유하는 core 로직입니다). 주지 않으면 어댑터가 경로별로 선언한 기본값을 씁니다. | 동일합니다. | 어댑터 선언값은 두 CLI 모두 포그라운드·백그라운드 600000입니다(허용 범위 5000~3600000). 슬래시 커맨드로 실행한 포그라운드 호출에는 서브에이전트가 540000을 붙입니다. companion을 직접 실행하면 600000입니다. |
| `--files <glob>` | 문자열입니다. 절대경로 순회 검사를 먼저 하지만, 그 검사를 통과해도 항상 `CCP-INVALID-001`("--files is not supported in the MVP")로 거부합니다. | 선언하지 않습니다. 주면 `CCP-INVALID-001`로 거부합니다. | 없음 |
| `--task` | 문자열입니다. 값이 있으면 위치 인자보다 우선하는 프롬프트 값으로 씁니다. | 동일합니다. | 없음(주면 위치 인자 프롬프트보다 우선합니다) |
| `--effort low\|medium\|high` | bool 플래그로 선언되어 있지만, 값과 무관하게 항상 `CCP-INVALID-001`("`--effort` is not supported by Antigravity")로 거부합니다. | 문자열 열거형입니다. `-c model_reasoning_effort=<level>`로 변환되어 codex 설정 오버라이드로 전달됩니다. | 없음 |
| `--write` | bool 플래그로 선언되어 있지만, 값과 무관하게 항상 `CCP-INVALID-001`("`--write` is not supported by Antigravity")로 거부합니다. | 선언하지 않습니다. 주면 `CCP-INVALID-001`로 거부합니다. | 없음 |
| `--cwd DIR` | 문자열입니다. 위임한 CLI를 이 디렉터리에서 실행합니다. agy에 따로 넘기는 플래그는 없습니다. 존재하는 디렉터리가 아니면 CLI를 실행하기 전에 `CCP-INVALID-001`로 거부합니다. | 문자열입니다. 실행 디렉터리와 존재 확인은 Antigravity와 같고, `-C <dir>`로도 codex exec에 전달됩니다. | 두 CLI 모두 `process.cwd()`입니다. |
| `--model NAME` | 문자열입니다. `--model <값>`으로 agy에 전달합니다. 값은 `agy models`가 보여 주는 slug나 표시명이며, 잘못된 값은 `CCP-AG-003`으로 중단합니다. | 문자열입니다. `-m <model>`로 codex exec에 전달되며, 생략하면 codex CLI 자체 기본 모델을 씁니다. | 없음(생략 시 각 CLI 자체 기본값) |

`--mcp` 값은 쉼표로 구분한 MCP 서버 이름 목록입니다. 각 이름의 앞뒤 공백과 빈 항목은 버리고, 중복된 이름은 한 번만 확인합니다. 이름은 영문자나 숫자로 시작하고 영문자, 숫자, `.`, `_`, `-`만 쓸 수 있습니다. 이 규칙을 어기거나 값이 비어 있으면 `CCP-INVALID-001`로 거부합니다. 등록 목록과는 대소문자를 구분해 정확히 일치하는지 비교합니다. `--fallback-claude`와 함께 주면 값 검사와 확인을 모두 건너뜁니다. 백그라운드 호출도 job을 만들기 전에 같은 확인을 거치며, 확인에 실패하면 `job_id` 대신 에러 envelope을 돌려줍니다. CCP는 안내한 등록·활성화 명령을 직접 실행하지 않습니다. 조회 결과 원문은 인증 헤더 같은 비밀을 담을 수 있으므로 서버 이름과 활성 여부만 읽고, 어디에도 저장하거나 출력하지 않습니다.

Codex rescue 호출은 `-- "실제 과제 문자열"`처럼 구분자를 씁니다. 이 구분자 뒤에 오는 모든 토큰은 옵션이 아니라 위치 인자, 즉 프롬프트로 취급됩니다.

Antigravity 호출에 자동으로 붙는 도구 권한 자동 승인 플래그와 그 설정 방법은 [시작하기](./getting-started.md) 문서의 '설정과 보안' 절을 참고하십시오.

## 선언하지 않은 플래그의 처리

두 companion은 각 CLI가 선언한 플래그 목록으로 인자를 분류합니다. `--` 구분자 앞에 선언하지 않은 플래그가 있으면 작업을 시작하기 전에 `CCP-INVALID-001`로 거부합니다. `--name`, `--name=value`, `-x`처럼 `-`로 시작하는 두 글자 이상의 토큰이 모두 대상이며, 거부 응답은 첫 번째 플래그 하나만 알려 줍니다. 위 표에서 "선언하지 않습니다"로 적힌 플래그도 여기에 해당합니다. 플래그 이름은 위 표의 철자(`--timeout-ms`, `--job-id`처럼 소문자와 `-`)로만 받으며, `--timeoutMs`처럼 camelCase로 쓰면 선언하지 않은 플래그로 거부합니다.

거부 envelope의 `message`는 어느 CLI가 어느 플래그를 지원하지 않는지 알려 주고, `action`은 그 CLI가 받는 플래그 목록을 담습니다. `details.unsupported_flag`(Antigravity는 `error.details.unsupported_flag`)에는 플래그 이름만 들어갑니다. `--name=value`로 준 값은 비밀이 섞여 있을 수 있으므로 envelope에 싣지 않습니다.

`--` 뒤의 토큰은 `-`로 시작해도 전부 과제 문자열로 넘어갑니다. `-` 한 글자도 과제의 일부로 다룹니다. 과제가 `-`로 시작하면 `--` 뒤에 두거나, Antigravity에서는 `--task`로 넘깁니다.

선언한 플래그는 두 CLI 모두 `--name=value` 형태로도 줄 수 있습니다. `--background`와 `--fallback-claude`에 값을 주면 `true`·`1`은 참, `false`·`0`은 거짓으로 읽습니다. 그 밖의 bool 플래그는 `=값`을 주면 값과 무관하게 켜진 것으로 봅니다. 예를 들어 Antigravity의 `--sandbox=false`도 샌드박스를 켭니다. 공백으로 구분해 값을 줄 때의 규칙은 CLI마다 다릅니다. Antigravity는 문자열·정수 플래그 뒤의 토큰을 항상 값으로 읽고, Codex는 그 토큰이 `-`로 시작하지 않을 때만 값으로 읽습니다. Codex에서 `-`로 시작하는 값은 `--name=value`로 줍니다. 두 CLI 모두 bool 플래그는 뒤의 토큰을 값으로 읽지 않습니다.

## status·result·setup

`/ccp:antigravity-status <job_id>`와 `/ccp:codex-status <job_id>`는 `--background`로 만든 job의 현재 상태를 확인합니다.

조회한 job이 `running`인데 그 job을 맡은 프로세스가 이미 종료됐으면, status는 서브에이전트 종료 훅과 같은 규칙으로 그 job을 `failed`로 기록한 뒤 결과를 보여 줍니다. 규칙은 [아키텍처](./architecture.md) 문서의 '훅' 절을 참고하십시오. result는 기록을 정리하지 않으므로 결과를 받기 전에 status로 상태를 확인하십시오.

`/ccp:antigravity-result <job_id>`와 `/ccp:codex-result <job_id>`는 완료된 job의 요약과 `result_path`를 가져옵니다.

`/ccp:antigravity-setup`과 `/ccp:codex-setup`은 인자를 받지 않고 각 CLI의 설치와 인증 상태를 점검합니다.

`status`와 `result` 핸들러는 위치 인자 `<job_id>` 대신 `--job-id <uuid>`로도 값을 받을 수 있습니다(`parsed.flags.jobId || parsed.positional[0]`로 읽습니다). 위치 인자 사용을 권장하며 `--job-id`는 대안입니다. 두 CLI 모두 이 플래그를 선언합니다.

Antigravity는 job_id가 UUID v4 정규식 `^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`을 만족하는지 실제로 검사합니다. Codex는 이 검사 함수를 선언하지 않아 값이 있기만 하면 통과합니다. Codex의 job_id에는 형식 검사가 없습니다.

## 역할 커맨드

`/ccp:role`, `/ccp:role-status`, `/ccp:role-result`는 `ccp.json`에 정의한 역할로 작업을 위임합니다. 역할은 러너(Codex, Antigravity, Claude, 직접 선언한 CLI) 하나, 또는 여러 대상을 가리킵니다. 설정 파일의 위치와 형식, 병합 규칙, 역할 키는 [역할 설정](./roles.md) 문서에 있고, 이 절은 커맨드의 형태만 다룹니다.

`/ccp:role <role> <task>`에서 첫 단어가 역할 이름이고 그 뒤 전체가 과제입니다. 이 커맨드는 `role-rescue` 서브에이전트를 거쳐 `role-companion.mjs rescue <role> ... -- "<task>"`를 실행합니다. 받는 플래그는 `--background`, `--model NAME`, `--cwd DIR`, `--timeout-ms N`이고, 명령줄에 준 값이 역할에 적힌 값보다 우선합니다. 효과 수준, 샌드박스, MCP 같은 나머지 설정은 명령줄이 아니라 역할 정의에 둡니다. 대상이 여러 개인 역할에는 `--model`을 줄 수 없으며 `CCP-INVALID-001`로 거부합니다. 슬래시 커맨드로 실행한 포그라운드 호출에는 서브에이전트가 `--timeout-ms 540000`을 붙이므로 역할의 `timeout_ms`보다 이 값이 우선합니다. 백그라운드 호출과 companion 직접 실행에는 해당하지 않습니다.

대상이 여러 개인 역할은 모든 대상을 병렬로 실행하고 envelope 한 장을 돌려줍니다. `summary`는 `fan-out N targets: K ok, M failed` 머리줄로 시작하고, `details.targets`에는 대상마다 `runner`, `model`, `ok`, `error_code`, `recovery`, `job_id`, `result_path`가 한 항목씩 있습니다. 일부 대상만 실패하면 성공 envelope이고, 모든 대상이 실패해야 `CCP-ROLE-004`입니다. 요약이 잘리지 않은 포그라운드 Codex 대상은 job 기록이 없으므로 그 항목의 `job_id`와 `result_path`는 `null`입니다.

`--background`로 접수한 역할 job은 `/ccp:role-status <job_id>`와 `/ccp:role-result <job_id>`로 조회합니다. 대상이 여러 개인 역할도 `job_id` 하나로 접수됩니다. 조회는 설정 파일을 읽지 않고 job 기록에 남은 `mode`로 어댑터를 고르며, 역할은 접수할 때 한 번 해석됩니다. 접수한 뒤에 `ccp.json`을 고치거나 지워도 접수된 job에는 영향이 없습니다. Codex나 Antigravity를 가리키는 역할의 job은 각 CLI의 status·result 커맨드로도 조회할 수 있습니다. status가 고아 job을 `failed`로 정리하는 규칙은 다른 status 커맨드와 같습니다.

`/ccp:claude-setup`은 인자를 받지 않고 `claude` CLI의 설치(2.0.0 이상)와 로그인 상태를 점검합니다. 로그인 확인 명령의 출력은 계정 정보를 담을 수 있어 envelope과 job 파일에 복사하지 않습니다. 실패하면 `CCP-CLAUDE-004`(미설치), `CCP-CLAUDE-005`(버전 낮음), `CCP-CLAUDE-006`(로그인 안 됨)으로 돌려줍니다.

## companion 직접 실행

companion 스크립트는 슬래시 커맨드보다 많은 서브커맨드를 선언합니다. 다음 형태로 직접 실행할 수 있습니다.

```
node plugins/ccp/scripts/companion.mjs <antigravity|claude|codex> <subcommand> [...args]
```

또는 CLI를 고정한 별칭을 씁니다.

```
node plugins/ccp/scripts/antigravity-companion.mjs <subcommand> [...args]
node plugins/ccp/scripts/codex-companion.mjs <subcommand> [...args]
```

역할은 별도의 진입점으로 실행합니다. 조회와 취소는 job 기록의 `mode`로 어댑터를 고르므로 설정 파일이 필요하지 않습니다.

```
node plugins/ccp/scripts/role-companion.mjs rescue <role> [flags] -- "<task>"
node plugins/ccp/scripts/role-companion.mjs <status|result|cancel> <job_id>
```

Antigravity가 선언하는 서브커맨드는 `rescue`, `status`, `result`, `setup`, `preflight`입니다. Claude가 선언하는 서브커맨드는 `setup`, `rescue`, `status`, `result`, `cancel`입니다. Codex가 선언하는 서브커맨드는 `setup`, `rescue`, `status`, `result`, `cancel`입니다.

`preflight`는 Antigravity 전용이며 슬래시 커맨드가 없습니다. 하네스 스크립트가 인증 상태를 사전 점검할 때 직접 호출하는 용도입니다.

`cancel`은 슬래시 커맨드가 없고, `role-companion.mjs cancel <job_id>`로 실행합니다. Codex, Claude, 직접 선언한 러너의 job과 다중 대상(`fanout`) 역할의 job을 취소할 수 있으며, Codex와 Claude는 `companion.mjs <codex|claude> cancel <job_id>`로도 됩니다. Antigravity는 `cancel`을 선언하지 않으므로 `CCP-INVALID-001`로 거부합니다. 진행 중인 job을 취소합니다. 작업 프로세스와 그 프로세스가 실행한 CLI는 같은 프로세스 그룹에 있으므로, 그룹 전체에 종료 신호(SIGTERM)를 보내 위임한 CLI도 함께 멈춥니다. 그룹에 신호를 보낼 수 없으면 작업 프로세스 하나에만 보냅니다. 종료 신호를 무시하는 CLI나 스스로 새 프로세스 그룹을 만든 하위 프로세스는 남을 수 있습니다. 취소할 수 없는 상태에서 호출하면 오류를 반환합니다. 원인과 조치는 [문제 해결](./troubleshooting.md) 문서의 '에러 코드' 절을 참고하십시오.

## /ccp:audit

`/ccp:audit`는 companion 경로를 쓰지 않고 harness-audit.js를 직접 실행하는 별도 커맨드입니다. job 경로 해석은 companion과 같은 규칙(`resolvePaths`)을 따르며, 보고서는 `_workspace/_audits/` 아래에 절대 경로로 기록됩니다. envelope의 `result_path`와 `summary`도 모두 절대 경로입니다.

`--since`는 `YYYY-MM-DD` 형식만 받습니다. 그 밖의 값은 오류 없이 무시되고 모든 job을 감사합니다. `--format`은 `md` 또는 `json`이며 기본값은 `md`입니다.

예전 `result_file_path` 키만 가진 job 기록도 `result_path`로 자동 정규화되어 읽힙니다.

감사는 0에서 5점 사이로 8개 카테고리를 채점합니다. `N/A` 판정은 합계와 만점 모두에서 제외됩니다.

| 카테고리 | 판정 |
|---|---|
| context_efficiency | `summary_3lines`가 없거나 500자 이하인 job의 비율 × 5 |
| cost_efficiency | `token_usage.estimated`가 false인 job의 비율 × 5 |
| router_accuracy | `_workspace/04_router_report.md`가 있으면 5점, 없으면 N/A입니다(정확도를 실측하지 않습니다). |
| double_billing | 요약이 없거나 결과 파일 바이트 수가 요약 길이보다 큰 job의 비율 × 5 |
| fallback_health | job이 없으면 N/A입니다. `CCP-OAUTH-001`이 0건이면 5점, 있으면 3점입니다(재호출 추적은 아직 구현되지 않았습니다). |
| plugin_compat | `plugin.json`의 표준 5개 필드가 존재하는 비율 × 5 |
| borrowed_code_documented | (`LICENSES/` 3종 존재 + Apache 5개 파일 헤더 존재) / 2 × 5 |
| secret_leak | 비밀 패턴(Bearer, ANTIGRAVITY_API_KEY, GEMINI_API_KEY, AKIA로 시작하는 값 등)이 없으면 5점, 있으면 0점 |

job이 하나도 없으면 `CCP-AUDIT-001`을 반환합니다. 보고서 디렉터리 생성이나 쓰기가 실패하면 `CCP-AUDIT-002`를 반환합니다. 두 코드의 원인 문구와 조치는 [문제 해결](./troubleshooting.md) 문서의 '에러 코드' 절을 참고하십시오.

마켓플레이스에서 설치한 경우에는 `LICENSES/` 디렉터리가 없을 수 있어 borrowed_code_documented 점수가 0이 될 수 있습니다.

## 응답 envelope

CCP의 companion과 감사 스크립트는 세 가지 형태 중 하나로 응답합니다: 성공, 백그라운드 접수, 에러입니다.

### 성공

성공 envelope의 키는 스키마에서 `additionalProperties: false`로 고정되어 있으며 다음 7개뿐입니다: `summary`, `summary_truncated`, `result_path`, `tokens`, `exit_code`, `auto_routed`, `details`. 이 중 `summary`, `tokens`, `exit_code` 세 개는 필수입니다.

`tokens`의 모양은 CLI마다 다릅니다. Antigravity는 `{ input, output, estimated: true }`이며, 문자 수에 0.25를 곱해 추정한 값입니다. Codex는 `{ input, cached, output, total }`이며 `estimated` 필드가 없고 실측값입니다. `total`은 `max(0, input - cached) + output`, 즉 캐시분을 제외한 신규 과금 토큰만 더한 값입니다. Claude는 `{ input, cached, output, estimated: false }`이며 Claude CLI가 보고한 값입니다. 다중 대상 역할은 성공한 대상의 `input`과 `output`을 합한 `{ input, output, estimated }`입니다.

`details.mode`의 실제 값은 Antigravity에서 서브커맨드에 따라 달라집니다. `rescue`와 `result`는 `antigravity`, 백그라운드 접수는 `background`, `--fallback-claude`를 쓴 경우는 `fallback_claude`입니다. `setup`, `preflight`, `status`는 `details`에 `mode` 키 자체가 없습니다. Codex는 서브커맨드와 무관하게 항상 `codex`입니다. Claude는 항상 `claude`입니다. 역할 계층은 직접 선언한 CLI에 `runner`를, 대상이 여러 개인 역할에 `fanout`을 씁니다. 스키마가 허용하는 값은 다음과 같습니다.

| `details.mode` | 뜻 |
|---|---|
| `antigravity` | Antigravity의 `rescue`와 `result` 응답입니다. |
| `claude` | Claude 러너의 응답입니다. |
| `codex` | Codex의 응답입니다. |
| `fanout` | 대상이 여러 개인 역할의 응답입니다. `details.targets`에 대상별 항목이 있습니다. |
| `router` | 라우터의 결정 응답입니다. |
| `runner` | `ccp.json`의 `runners`에 선언한 CLI의 응답입니다. `details.runner`에 선언한 이름이 있습니다. |

`result_path`는 Codex의 포그라운드 rescue 중 요약이 잘리지 않은 경우에만 `null`이 됩니다. 이 경우 job 기록 자체를 남기지 않기 때문입니다. Antigravity는 포그라운드도 항상 job 기록을 남기므로 `result_path`가 항상 채워지고, Claude 러너와 선언한 러너, 다중 대상 역할도 같습니다.

`summary`는 500자를 넘지 않습니다. 500자를 넘으면 문장 경계에서 우선 자르고, 문장 경계가 예산의 60% 미만 지점이면 공백 경계로 자르고, 그마저 없으면 지정된 길이에서 그대로 자릅니다. 잘린 자리에는 `...(truncated)` 표시가 붙고, 이때만 `summary_truncated`가 `true`입니다. 잘리지 않았을 때 `false`를 명시하지는 않습니다. 전문은 `result_path`가 가리키는 파일에 남습니다.

### 백그라운드 접수

`--background`로 접수되면 스키마 검증 대상이 아닌 세 번째 형태로 응답합니다: `{ job_id, status: "queued", next_action, details? }`.

### 에러

에러 envelope은 `error.code`, `error.message`, `error.action`, `error.recovery`와 최상위의 `exit_code`, `auto_routed`, `details`로 구성됩니다. `recovery` 값의 의미와 두 CLI 사이의 세부 구조 차이는 [아키텍처](./architecture.md) 문서의 'envelope과 에러 코드 체계' 절을 참고하십시오.

### exit code

companion은 두 CLI 공통으로 성공 시 0, 에러 시 1을 반환합니다.

## 다음 문서

라우터가 슬래시 없는 프롬프트를 어떻게 CLI로 분기하는지 알아보려면 [라우터](./router.md) 문서를 참고하십시오.
