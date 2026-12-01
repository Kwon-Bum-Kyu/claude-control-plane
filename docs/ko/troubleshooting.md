# 문제 해결

이 문서에서는 CCP 사용 중 만나는 에러 코드와 훅 안내 메시지, setup 커맨드의 확인 항목을 정리합니다.

## 에러 코드

모든 에러는 JSON envelope의 `error.code` 값으로 표시됩니다. 실패한 호출은 `result_path`를 돌려주지 않습니다. `details` 안의 `stderr_head`나 `stdout_head`(코드에 따라 있는 경우), 또는 job 디렉터리(`_workspace/_jobs/<job_id>/`)의 로그 파일을 확인합니다. 어떤 필드와 로그를 확인해야 하는지는 코드마다 다르며 아래 표의 "다음 행동" 칸에 적어 두었습니다. 에러 코드의 형식과 카탈로그 병합 규칙, envelope 구조의 세부 사항은 [아키텍처](./architecture.md)를 참고하십시오.

| 코드 | 발생 CLI | 원인 | 다음 행동 | recovery |
|------|----------|------|-----------|----------|
| CCP-INVALID-001 | 공용 | 인자 파싱에 실패했습니다. 해당 CLI가 선언하지 않은 플래그, 지원하지 않는 플래그, 존재하지 않는 `--cwd` 디렉터리도 이 코드로 거부됩니다. 선언하지 않은 플래그는 `details.unsupported_flag`(antigravity는 `error.details.unsupported_flag`)에 이름이 담깁니다. 어떤 플래그가 어떤 CLI에서 거부되는지는 [슬래시 커맨드](./slash-commands.md)를 참고하십시오 | `action`에 적힌 지원 플래그 목록과 사용법을 확인하고 다시 시도합니다 | abort |
| CCP-JOB-001 | 공용 | 지정한 job_id를 찾을 수 없습니다. codex는 job 메타데이터가 손상된 경우도 이 코드로 처리합니다(CCP-JOB-003을 쓰지 않습니다) | job_id를 다시 확인합니다 | abort |
| CCP-JOB-002 | 공용 | job이 아직 끝나지 않았습니다. codex는 대기 중이거나 실행 중인 상태를 전부 이 코드로 나타냅니다 | status 커맨드로 상태를 확인한 뒤 다시 시도합니다 | retry |
| CCP-JOB-003 | antigravity, claude, 역할 | job 메타데이터가 손상되었습니다. 역할 job의 조회(`/ccp:role-status`, `/ccp:role-result`)에서는 job 기록에 적힌 러너 종류를 읽을 수 없을 때도 이 코드가 나옵니다(codex는 손상된 메타데이터도 CCP-JOB-001로 처리합니다) | job 디렉터리를 삭제하고 새 job을 만듭니다 | abort |
| CCP-JOB-004 | 공용 | 결과 파일이 없습니다. codex는 완료되지 않은 상태(실패, 취소 등) 전부를 이 코드로 나타냅니다 | rescue를 다시 호출합니다 | abort |
| CCP-JOB-409 | codex | 현재 상태에서는 취소할 수 없습니다(antigravity는 cancel 서브커맨드가 없어 이 코드에 도달하지 않습니다) | job 상태를 확인하고 다시 시도합니다 | abort |
| CCP-TIMEOUT-001 | 공용 | CLI 응답이 시간 안에 끝나지 않았습니다. CLI 실행이 이 코드로 끝나는 것은 제한 시간을 넘긴 경우뿐이며, 제한 시간 전에 다른 이유로 종료 신호를 받은 CLI는 실행 실패 코드로 보고합니다. job을 맡은 프로세스(백그라운드는 작업 프로세스, antigravity 포그라운드는 companion 프로세스)가 종료됐는데 `running`으로 남은 job이나, pid가 없는 job이 그 job의 타임아웃에 유예 시간을 더한 시간을 넘기고도 `running`이면, 서브에이전트 종료를 감지하는 훅이나 status 조회가 이 코드로 `failed` 처리하기도 합니다 | 다시 시도하거나 `--background`로 비동기 실행합니다 | retry |
| CCP-SETUP-002 | 공용 | Node.js 메이저 버전이 요구치 미만입니다 | Node.js를 설치하거나 갱신하고 다시 실행합니다. 정확한 최소 버전은 [시작하기](./getting-started.md)를 참고하십시오 | abort |
| CCP-MCP-001 | 공용 | rescue에 `--mcp`로 적은 MCP 서버가 대상 CLI에 등록되어 있지 않거나, 등록되어 있지만 비활성이거나, 등록 목록을 읽지 못했습니다. 어느 경우인지는 `details.mcp`(antigravity는 `error.details.mcp`)의 `missing`, `disabled`, `list_error`로 구분합니다 | `action`에 적힌 등록 명령(`mcp add`)이나 활성화 명령(`mcp enable`)을 직접 실행하고 같은 rescue 호출을 다시 합니다. 등록 명령의 자리표시자는 서버 실행 명령으로 바꿉니다. 목록을 읽지 못한 경우에는 `action`에 적힌 조회 명령을 직접 실행해 확인하거나 `--mcp` 없이 다시 호출합니다 | abort |
| CCP-SETUP-001 | antigravity | agy가 설치되어 있지 않거나 버전이 최소 요구치 미만입니다 | `curl -fsSL https://antigravity.google/cli/install.sh \| bash`로 설치하거나 `agy update`로 갱신하고, `~/.local/bin`이 PATH에 있는지 확인한 뒤 `/ccp:antigravity-setup`을 다시 실행합니다 | abort |
| CCP-OAUTH-001 | antigravity | antigravity 인증이 없거나 유효하지 않습니다 | `agy`를 한 번 대화형으로 실행해 인증하거나 `/ccp:antigravity-rescue --fallback-claude "<원래 작업>"`으로 전환합니다. 인증 관련 환경 변수는 [시작하기](./getting-started.md)를 참고하십시오 | fallback |
| CCP-AG-001 | antigravity | antigravity CLI 실행이 실패했습니다(그 외 실패의 기본 분류입니다). CLI를 실행하지 못한 경우(실행 권한 없음, 경로 없음)와 CLI 출력이 표준출력·표준에러 합계 256 MiB를 넘은 경우도 이 코드입니다. 백그라운드 job이면 기록의 `error.spawn_code`에 원인이 남습니다 | job 디렉터리의 `agy.log`를 확인하거나(에러 상세에 job_id가 있습니다) 메인 Claude 에이전트로 다시 시도합니다 | retry |
| CCP-AG-002 | antigravity | antigravity 무료 등급 쿼터를 초과했습니다 | 나중에 다시 시도하거나 `--fallback-claude`를 씁니다 | fallback |
| CCP-API-001 | 현재 발생하지 않음 | Claude Code 버전이 CCP 요구치 미만이라는 뜻으로 카탈로그에 선언되어 있지만, 이 조건을 실제로 검사하는 코드가 없습니다 | 해당 없음 | abort |
| CCP-SETUP-101 | codex | Codex CLI가 설치되어 있지 않습니다 | `brew install codex` 또는 `npm install -g @openai/codex`로 설치하고 다시 실행합니다 | abort |
| CCP-SETUP-102 | codex | Codex CLI 버전이 최소 요구치 미만입니다 | Codex CLI를 갱신하고 다시 실행합니다. 정확한 최소 버전은 [시작하기](./getting-started.md)를 참고하십시오 | abort |
| CCP-OAUTH-101 | codex | Codex 인증이 필요합니다. codex는 rescue 호출마다 실제로 인증 상태를 확인합니다 | `codex login`을 실행하거나 `--fallback-claude`를 씁니다 | fallback_claude |
| CCP-CODEX-001 | codex | Codex CLI 실행이 실패했습니다. 타임아웃이 아닌 실패는 전부 이 코드 하나로 분류됩니다. CLI를 실행하지 못한 경우(실행 권한 없음, 경로 없음)와 CLI 출력이 표준출력·표준에러 합계 256 MiB를 넘은 경우도 이 코드입니다. 백그라운드 job이면 기록의 `error.spawn_code`에 원인이 남습니다 | 백그라운드 job이면 job 디렉터리의 `stderr.log`를 확인하고, 아니면 Claude에서 다시 시도합니다 | retry |
| CCP-CODEX-002 | codex | Codex 응답에서 유효한 JSONL 이벤트를 찾지 못했습니다. 포그라운드와 백그라운드가 같습니다. 백그라운드 job은 `failed`(`exit_code` 0)로 기록되고 `/ccp:codex-result`는 CCP-JOB-004를 돌려줍니다 | `details.stdout_head`(첫 200자)를 확인하고 다시 시도하거나 Claude에서 처리합니다. 백그라운드 job에는 `stdout_head`가 남지 않으므로 포그라운드로 다시 실행합니다 | retry |
| CCP-ROLE-001 | 역할(`/ccp:role`) | 역할 설정 파일(`~/.claude/ccp.json` 또는 프로젝트의 `.claude/ccp.json`)을 읽지 못했습니다. 읽기 실패, JSON 오류, 최상위가 객체가 아닌 경우입니다. CLI는 실행하지 않았습니다 | `message`의 파일을 고치거나 지우고 다시 실행합니다. 다른 쪽 파일로 대신 실행하지 않습니다. 형식은 [역할 설정](./roles.md)을 참고하십시오 | user_action_required |
| CCP-ROLE-002 | 역할(`/ccp:role`) | 역할 호출이나 정의가 잘못되었습니다. 역할 이름이 없거나 규칙에 어긋남, 정의되지 않은 역할, 알 수 없는 최상위 키나 역할 키, 값의 형식 오류, 미선언·예약된 러너 이름, 프로젝트 파일 역할의 `sandbox` 키, 선언 러너 템플릿의 값 없는 자리표시자 등입니다 | `message`가 가리키는 파일과 키를 고칩니다. 정의되지 않은 역할이면 `action`에 나온 두 설정 파일 경로와 정의된 역할 목록을 확인합니다. 프로젝트 파일 역할의 `sandbox`는 전역 파일의 역할로 옮깁니다 | user_action_required |
| CCP-ROLE-003 | 역할(`/ccp:role`) | 프로젝트 설정 파일에 `runners`가 있습니다. 빈 객체여도 거부합니다. `runners`는 전역 파일에서만 읽습니다 | 선언을 `~/.claude/ccp.json`으로 옮깁니다. 프로젝트 역할은 전역에 선언된 러너를 쓸 수 있습니다 | user_action_required |
| CCP-ROLE-004 | 역할(다중 대상) | 다중 대상 역할의 모든 대상이 실패했습니다. 일부만 실패하면 이 코드가 아니라 성공 envelope으로 돌아옵니다 | `details.targets`에서 대상별 오류 코드와 `recovery`를 보고 필요한 대상을 다시 실행합니다 | user_action_required |
| CCP-ROLE-005 | 역할(다중 대상) | 다중 대상 결과를 읽지 못했습니다. 집계기가 비정상 종료했거나 출력을 해석하지 못했거나, 전체 시간 제한이 15000ms보다 짧은 경우입니다 | 다시 시도합니다. `--timeout-ms`가 15000 미만이면 늘립니다 | retry |
| CCP-RUNNER-001 | 선언 러너 | 선언 러너의 CLI가 0이 아닌 코드로 끝났습니다 | `details.stderr_head`를 확인하거나 같은 인자로 CLI를 직접 실행해 봅니다 | retry |
| CCP-RUNNER-002 | 선언 러너 | 선언 러너의 CLI를 시작하지 못했습니다(`ENOENT`, `EACCES`) | 전역 파일의 `bin`이 절대 경로이거나 PATH에 있는 명령이고 실행 가능한지 확인합니다 | user_action_required |
| CCP-CLAUDE-001 | claude | claude CLI 실행이 실패했습니다. 다른 코드로 분류되지 않은 실패와 그 밖의 API 오류가 여기에 속합니다 | `details.stderr_head`를 확인하고 다시 시도합니다 | retry |
| CCP-CLAUDE-002 | claude | claude CLI의 JSON 출력을 읽지 못했습니다. 표준 출력이 JSON이 아니거나 형태가 다릅니다 | `details.stdout_head`를 확인하고 다시 시도합니다 | retry |
| CCP-CLAUDE-003 | claude | 선택한 claude 모델을 쓸 수 없습니다 | 역할의 `model`이나 `--model`을 다른 모델(예: `haiku`, `sonnet`, `opus`)로 바꿉니다 | user_action_required |
| CCP-CLAUDE-004 | claude | claude CLI(`claude`)가 설치되어 있지 않습니다 | Claude Code를 설치하고 `claude`가 PATH에 있는지 확인한 뒤 `/ccp:claude-setup`을 실행합니다 | user_action_required |
| CCP-CLAUDE-005 | claude | claude CLI가 이 플러그인이 요구하는 버전(2.0.0 이상)보다 낮거나, 플래그를 인식하지 못합니다 | Claude Code를 갱신하고 `/ccp:claude-setup`을 실행합니다 | user_action_required |
| CCP-CLAUDE-006 | claude | claude 인증이 없거나 유효하지 않습니다 | `claude auth login`을 실행하거나 `ANTHROPIC_API_KEY`를 설정한 뒤 `/ccp:claude-setup`을 실행합니다 | user_action_required |
| CCP-CLAUDE-007 | claude | claude 사용 한도에 닿았습니다. 메인 세션과 같은 구독 한도입니다 | 한도가 풀릴 때까지 기다리거나 다른 러너의 역할을 씁니다 | user_action_required |
| CCP-AG-003 | antigravity | antigravity가 `--model`이나 역할의 `model`로 준 모델 이름을 인식하지 못했습니다. `agy models`가 보여 주는 이름 중에도 실행에서 거부되는 것이 있습니다 | `agy models`로 모델 이름을 확인하고 `--model`이나 역할의 `model`을 고칩니다. 거부된 호출의 job 기록(`details.error.stderr_head`)에 실행이 받아들이는 이름 목록이 있습니다 | user_action_required |
| CCP-AUDIT-001 | 감사(`/ccp:audit`) | 감사할 job 데이터가 없습니다 | `--since` 범위를 조정하고 다시 시도합니다 | abort |
| CCP-AUDIT-002 | 감사(`/ccp:audit`) | 감사 스크립트 실행이 실패했습니다(보고서 쓰기 실패를 포함합니다) | 나중에 다시 시도하거나 로그를 확인합니다 | retry |
| CCP-INVALID-001 | 라우터(`router-decide.mjs`) | `--prompt`도, 표준 입력의 `prompt`도 없이 실행했습니다(exit code 2) | `--prompt "<텍스트>"`를 주거나 표준 입력으로 `{"prompt":"..."}`를 넘깁니다 | user_action_required |
| CCP-ROUTER-001 | 라우터(`router-decide.mjs`) | 라우팅 분류 중에 예외가 발생했습니다(exit code 3) | 자동 라우팅에 기대지 말고 슬래시 커맨드로 직접 위임합니다 | abort |

## 훅 안내 메시지

다음 표식은 훅과 라우터가 텍스트에 직접 덧붙이는 안내입니다. 이 중 CCP-ROUTER-001은 `router-decide.mjs`가 JSON 에러 코드로도 쓰며, 그 경우는 위 에러 코드 표를 참고하십시오. 결정 로직과 조건의 자세한 내용은 [라우터](./router.md)를 참고하십시오.

- CCP-ROUTER-001: 라우팅 결정이 비효율적일 수 있다고 추천만 하는 표식입니다.
- CCP-ROUTER-002: 라우터가 자동으로 위임한 결과의 요약 앞에 붙는 표식입니다.
- CCP-META-WARN: 헤드리스 자동화가 의심되는 프롬프트에 덧붙는 경고 표식입니다.

## setup이 확인하는 것

`/ccp:antigravity-setup`과 `/ccp:codex-setup`은 다음 순서로 확인합니다.

1. Node.js 메이저 버전을 확인합니다. 20 미만이면 CCP-SETUP-002로 중단합니다. 패치 버전(20.19, 22.7 등)까지는 검사하지 않고 메이저 버전만 봅니다.
2. CLI 설치와 버전을 확인합니다. 미달이면 antigravity는 CCP-SETUP-001, codex는 설치 누락이면 CCP-SETUP-101, 버전 미달이면 CCP-SETUP-102로 중단합니다.
3. 인증을 실제 호출로 확인합니다. antigravity는 60000ms, codex는 30000ms 안에 응답이 없으면 시간 초과로 처리합니다.

2번의 버전 확인도 인증 확인과 같은 시간(antigravity 60000ms, codex 30000ms) 안에 끝나지 않으면 설치되지 않은 것으로 처리합니다. 아래 알려진 한계를 참고하십시오.

setup이 확인하는 인증과 rescue 호출 직전의 인증은 확인 방식이 다릅니다. antigravity는 rescue 호출마다 자격 증명이 존재하는지만 저비용으로 확인하고, 실제 CLI 호출로 인증을 확인하는 것은 setup 뿐입니다. codex는 rescue 호출마다 실제로 인증 상태를 확인하는 호출을 수행합니다.

CLI 설치와 인증 명령 자체는 [시작하기](./getting-started.md)를 참고하십시오.

`/ccp:claude-setup`은 claude 러너를 쓰기 전에 확인하는 커맨드입니다. Node.js 메이저 버전, `claude --version`(미설치는 CCP-CLAUDE-004, 2.0.0 미만은 CCP-CLAUDE-005), 로그인 신호(`ANTHROPIC_API_KEY` 또는 Claude 설정 디렉터리), `claude auth status`의 종료 코드 순으로 확인하고, 로그인 신호가 없거나 종료 코드가 0이 아니면 CCP-CLAUDE-006입니다. `auth status`의 출력은 envelope과 job 파일에 옮기지 않습니다. 세션 시작 점검 훅도 설치된 claude를 점검하며 문제가 있으면 이 커맨드를 안내합니다.

## 자주 묻는 질문

- **`--write`를 antigravity에 주면 어떻게 되나요?** antigravity는 `--write`를 지원하지 않는 플래그로 선언해 두어 값과 무관하게 항상 CCP-INVALID-001로 거부합니다. codex는 `--write`를 선언하지 않으므로 선언하지 않은 플래그로 CCP-INVALID-001을 받습니다.
- **`--effort`를 antigravity에 주면 왜 거부되나요?** antigravity는 `--effort`를 지원하지 않는 플래그로 등록해 두어 값과 무관하게 항상 CCP-INVALID-001로 거부합니다. codex는 이 값을 실제로 CLI 호출에 반영합니다.
- **`result_path`가 null로 돌아왔습니다.** codex의 포그라운드 rescue 중 요약이 잘리지 않은 경우는 job 기록을 남기지 않아 `result_path`가 null입니다. antigravity는 포그라운드에서도 항상 job 기록을 남겨 값이 채워집니다.
- **타임아웃 기본값이 궁금합니다.** `--timeout-ms`를 주지 않으면 슬래시 커맨드로 실행한 포그라운드 호출은 540000ms를 씁니다. 서브에이전트가 이 값을 붙이므로, CLI가 끝나지 않아도 Bash `timeout`(600000ms)보다 먼저 companion이 `CCP-TIMEOUT-001`을 돌려줍니다. 백그라운드 워커는 어댑터의 `timeouts.background`를, companion을 직접 실행한 포그라운드 호출은 `timeouts.foreground`를 씁니다. 현재 두 CLI 모두 두 값이 600000ms입니다. 정확한 기본값은 [슬래시 커맨드](./slash-commands.md)를 참고하십시오.
- **포그라운드 rescue가 envelope 대신 'moved to the background' 안내를 돌려줬습니다.** 포그라운드 호출은 서브에이전트가 지정한 Bash `timeout`(600000ms) 안에서만 envelope을 돌려줄 수 있습니다. `--timeout-ms`를 540000보다 크게 주었거나, 환경 변수 `BASH_MAX_TIMEOUT_MS`로 Bash 도구의 최대 제한 시간(10분)을 그보다 낮춘 환경에서는 companion이 응답하기 전에 명령이 백그라운드로 넘어가고, 서브에이전트가 끝날 때 작업이 함께 중단될 수 있습니다. 이때 서브에이전트는 그 안내를 그대로 돌려주고 다시 실행하지 않습니다. 오래 걸리는 작업은 `--background`로 실행한 뒤 status·result 커맨드로 결과를 받으십시오.
- **감사(`/ccp:audit`) 점수가 예상보다 낮게 나옵니다.** 마켓플레이스로 설치한 환경에는 `LICENSES/` 디렉터리가 없을 수 있어 차용 코드 문서화 점수가 낮아질 수 있습니다. 이 항목은 설치 방식에 따른 차이이며 코드 결함이 아닙니다.

## 알려진 한계

- setup과 preflight에서 버전 확인이 시간 상한(antigravity 60000ms, codex 30000ms)을 넘기면 시간 초과가 아니라 미설치 또는 구버전 코드(CCP-SETUP-001, CCP-SETUP-101)가 나옵니다. CCP-TIMEOUT-001의 안내인 `--background`는 setup에 맞지 않아 기존 코드로 안내합니다.
- codex가 설치되어 있지 않으면 rescue는 CCP-SETUP-101이 아니라 CCP-OAUTH-101을 돌려줍니다. rescue 전에 같은 바이너리로 도는 인증 확인이 먼저 실패하기 때문입니다. `/ccp:codex-setup`으로 설치 여부를 확인하십시오.
- rescue 중 CLI 바이너리를 찾지 못하면(ENOENT) 미설치 코드가 아니라 실행 실패 코드(CCP-AG-001, CCP-CODEX-001)가 나옵니다. 백그라운드 job이면 기록의 `error.spawn_code`가 `ENOENT`입니다.

## 버그 신고

이 문서로 해결되지 않으면 저장소의 이슈 트래커에 등록합니다. 이슈 작성 방법과 실재하는 라벨 목록은 [CONTRIBUTING.md](../../CONTRIBUTING.md)를 참고하십시오. 등록할 때는 실행한 커맨드, 받은 에러 코드, job_id(있다면)를 함께 적으면 원인을 더 빠르게 좁힐 수 있습니다.

## 다음 문서

- [시작하기](./getting-started.md)
- [슬래시 커맨드](./slash-commands.md)
- [라우터](./router.md)
- [아키텍처](./architecture.md)
- [README](../../README.md)

