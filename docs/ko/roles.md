# 역할 설정

이 문서는 `ccp.json`에 역할을 정의하고 `/ccp:role`로 호출하는 방법을 다룹니다. 설정 파일의 형식과 병합 규칙, 러너와 역할 키, 다중 대상, claude 러너, 이미지 역할, 보안 규칙, 오류 코드와 제한 사항을 설명합니다.

## 개요

역할은 이름 하나에 러너(CLI)와 모델, 실행 옵션을 묶어 둔 설정입니다. 사용자는 `/ccp:role <역할> <과제>`로 역할 이름만 말하면 되고, 어떤 CLI와 모델이 일하는지는 설정 파일이 정합니다. 위임의 구조는 `/ccp:codex-rescue`와 같습니다. 서브에이전트(`role-rescue`)가 `role-companion.mjs`를 한 번 실행하고, 메인 세션에는 500자 이하의 요약과 결과 파일 경로가 담긴 envelope 한 장만 돌아옵니다. 실패해도 자동으로 재시도하거나 Claude로 대신 처리하지 않습니다. `error.recovery` 값을 보고 사용자가 다음 행동을 고릅니다.

러너는 두 종류입니다.

- 내장 러너: `antigravity`, `claude`, `codex`. 어댑터 파일이 있는 CLI이며, 이름은 `plugins/ccp/scripts/adapters/`의 파일 이름과 같습니다. antigravity CLI의 명령은 `agy`지만 러너 이름은 `antigravity`입니다.
- 선언 러너: 전역 설정 파일의 `runners`에 실행 파일과 인자 템플릿을 적어 코드 없이 붙이는 CLI입니다.

처음 쓰는 순서는 다음과 같습니다.

1. 홈 디렉터리에 `~/.claude/ccp.json`을 만듭니다. 전체 예시는 [설정 파일](#설정-파일)에 있습니다.
2. 사용하는 CLI에 로그인되어 있는지 확인합니다. claude 러너는 `/ccp:claude-setup`으로 확인합니다.
3. 역할을 호출합니다.

```
/ccp:role review src/auth.ts 의 토큰 검증 로직에서 빠진 예외 처리를 찾아 줘
/ccp:role review 이번 변경 전체를 검토해 줘 --background
/ccp:role brainstorm 캐시 무효화 전략 세 가지를 비교해 줘
```

역할 이름은 명령 뒤 첫 단어이고, 그 뒤 전체가 과제입니다. 호출에 쓸 수 있는 플래그는 `--background`, `--model NAME`, `--cwd DIR`, `--timeout-ms N`이며 과제 뒤에 적습니다.

결과는 envelope으로 돌아옵니다. `summary`에 요약이, `result_path`에 전체 응답이 담긴 파일 경로가 있습니다. 전체 응답이 필요할 때만 그 파일을 읽으십시오. `--background`로 호출하면 `job_id`가 바로 돌아오며, `/ccp:role-status <job_id>`로 진행을 보고 `/ccp:role-result <job_id>`로 결과를 받습니다. 자세한 내용은 [조회와 취소](#조회와-취소)를 참고하십시오.

관련 문서는 [슬래시 커맨드](./slash-commands.md), [아키텍처](./architecture.md), [문제 해결](./troubleshooting.md)입니다.

## 설정 파일

설정 파일은 두 곳에서 읽습니다.

| 위치 | 경로 | 용도 |
|---|---|---|
| 전역 | `~/.claude/ccp.json` | 모든 프로젝트에 적용되는 역할과 러너 선언 |
| 프로젝트 | `<프로젝트 루트>/.claude/ccp.json` | 그 프로젝트에서만 쓰는 역할 |

- 프로젝트 루트는 환경 변수 `CLAUDE_PROJECT_DIR`, 없으면 `CLAUDE_PROJECT_ROOT`, 둘 다 없으면 companion 프로세스의 현재 작업 디렉터리입니다. 홈 디렉터리는 Node.js의 `os.homedir()`가 돌려주는 값입니다. 홈 디렉터리에서 실행하면 두 경로가 같은 파일이므로 그 파일을 전역 파일로 한 번만 읽습니다.
- 위 경로는 POSIX(macOS, Linux) 기준입니다. Windows의 홈 경로에서 동작하는지는 확인하지 못했습니다.
- 두 파일 모두 없어도 오류가 아닙니다. 다만 호출한 역할이 정의되어 있지 않으므로 `CCP-ROLE-002`가 나옵니다.
- 파일을 읽거나 JSON으로 해석하지 못하면 `CCP-ROLE-001`로 멈추고 CLI를 실행하지 않습니다. 이때 다른 쪽 파일로 대신 실행하지 않습니다.
- 설정은 역할을 호출할 때(`rescue`)마다 읽습니다. 조회(`status`, `result`, `cancel`)는 설정을 읽지 않습니다.
- 최상위 키는 `runners`와 `roles`뿐이고 둘 다 객체여야 합니다. 다른 키가 있으면 `CCP-ROLE-002`입니다. 역할과 러너의 이름은 소문자로 시작하고 소문자, 숫자, `-`, `_`로 이루어져야 합니다.

아래는 전역 파일의 전체 예시입니다. 모델 이름은 자리표시자이므로 사용하는 CLI에서 실제로 쓸 수 있는 이름으로 바꾸십시오. antigravity 모델은 `agy models`로 확인합니다.

```json
{
  "runners": {
    "gen": {
      "bin": "/usr/local/bin/my-image-cli",
      "args": ["--model", "{model}", ["--size", "{size}"], "--out", "{job_dir}", "{task}"]
    }
  },
  "roles": {
    "research": { "runner": "antigravity", "model": "my-agy-model" },
    "coding": { "runner": "codex", "model": "my-codex-model", "effort": "high", "sandbox": "workspace-write" },
    "review": { "runner": "claude", "model": "haiku" },
    "image": { "runner": "antigravity" },
    "draw": { "runner": "gen", "model": "my-gen-model", "size": "1024x1024", "timeout_ms": 300000 },
    "brainstorm": {
      "targets": [
        { "runner": "claude", "model": "haiku" },
        { "runner": "antigravity", "model": "my-agy-model" }
      ]
    }
  }
}
```

아래는 프로젝트 파일의 전체 예시입니다. 프로젝트 파일에는 `runners`를 쓸 수 없고, 역할에는 `sandbox` 키를 쓸 수 없습니다([보안](#보안) 참고). 전역 파일에 선언된 러너는 프로젝트 역할에서 쓸 수 있습니다.

```json
{
  "roles": {
    "review": { "runner": "claude", "model": "sonnet" },
    "summarize-docs": { "runner": "antigravity", "model": "my-agy-model", "max_tokens": 2000 },
    "sketch": { "runner": "gen", "model": "my-gen-model", "size": "512x512" }
  }
}
```

## 병합 규칙

- `roles`는 역할 이름 단위로 합칩니다. 전역과 프로젝트에 같은 이름의 역할이 있으면 프로젝트의 정의가 전역 정의 전체를 대신합니다. 키 단위로 섞지 않으므로, 프로젝트 쪽에 적지 않은 키는 전역 정의에 있어도 적용되지 않습니다.
- 위 예시에서 프로젝트의 `review`는 전역의 `review`를 대신하므로 모델이 `sonnet`이 됩니다. 프로젝트 역할은 `sandbox`를 가질 수 없으므로, 전역 역할에 `sandbox`가 있었더라도 덮어쓴 역할은 그 값을 이어받지 않고 러너의 기본 권한으로 실행됩니다.
- `runners`는 전역 파일에서만 읽습니다. 프로젝트 파일에 `runners` 키가 있으면 빈 객체여도 `CCP-ROLE-003`으로 거부합니다. 선언 러너는 임의의 실행 파일을 가리킬 수 있고 허용 목록의 `role-companion.mjs *` 패턴 하나로 실행되므로, 저장소에 들어 있는 설정 파일이 실행 파일을 정하게 두지 않으려는 규칙입니다.
- 프로젝트 역할이 전역에 선언된 러너를 이름으로 쓰는 것은 허용됩니다.

## 러너

### 내장 러너

`runner`에 `antigravity`, `claude`, `codex` 중 하나를 적습니다. 내장 러너는 해당 슬래시 커맨드를 직접 호출할 때와 같은 방식으로 실행되고, 역할의 키는 그 CLI의 플래그로 바뀝니다([역할 키](#역할-키) 참고). 내장 러너에 임의의 원시 인자를 넘기는 `args` 키는 지원하지 않으며 `CCP-ROLE-002`로 거부됩니다. 원시 인자가 필요하면 선언 러너로 표현하십시오.

### 선언 러너

전역 파일의 `runners`에 이름을 붙여 선언합니다.

```json
"gen": {
  "bin": "/usr/local/bin/my-image-cli",
  "args": ["--model", "{model}", ["--size", "{size}"], "--out", "{job_dir}", "{task}"]
}
```

- `bin`은 비어 있지 않은 문자열이며, 절대 경로이거나 PATH에 있는 명령 이름입니다.
- `args`는 문자열 또는 문자열 배열의 목록입니다. 두 키 외의 키가 있으면 `CCP-ROLE-002`입니다.
- 문자열 안의 `{이름}`은 호출 때 값으로 바뀝니다. 값이 없는 자리표시자가 일반 문자열 항목에 있으면, CLI를 실행하기 전에 `CCP-ROLE-002`로 거부합니다.
- 배열 항목은 선택 그룹입니다. 그룹 안의 자리표시자 중 하나라도 값이 없으면 그룹 전체를 인자에서 뺍니다. 위 예시에서 역할에 `size`가 없으면 `--size`와 그 값이 함께 빠집니다.
- 값이 없다는 것은 정의되지 않았거나 `null` 또는 빈 문자열이라는 뜻입니다.
- 선언 러너의 이름은 내장 러너 이름이나 `fanout`과 같을 수 없습니다. 같으면 `CCP-ROLE-002`입니다.

사용할 수 있는 변수는 다음과 같습니다.

| 변수 | 값 |
|---|---|
| `{task}` | 호출한 과제 원문 |
| `{job_dir}` | 이 호출의 job 디렉터리 절대 경로. 결과 파일 `result.md`가 같은 디렉터리에 만들어집니다 |
| `{model}` | 역할의 `model` 또는 명령행의 `--model` 값 |
| `{cwd}` | 작업 디렉터리 |
| `{timeout_ms}` | 실제로 적용되는 시간 제한(밀리초) |
| 그 밖의 이름 | 역할에 적은 나머지 문자열·숫자 키. 위 예시의 `{size}`가 해당합니다 |

`args`에 `{task}`가 없으면 과제가 러너에 전달되지 않습니다. 러너의 표준 출력이 결과 본문이 되고, 표준 출력에 쓴 내용이 요약과 결과 파일로 이어집니다. 러너가 0이 아닌 코드로 끝나면 `CCP-RUNNER-001`, 실행 파일을 시작하지 못하면 `CCP-RUNNER-002`입니다. 러너가 토큰 수를 보고하지 않으므로 envelope의 토큰 값은 추정치입니다(`estimated: true`).

## 역할 키

역할의 키는 내장 러너의 플래그로 바뀝니다. 키 이름은 플래그 이름의 `-`를 `_`로 바꾼 것이고, 모두 snake_case여야 합니다. 값의 형식이 맞지 않으면 `CCP-ROLE-002`입니다.

| 키 | 형식 | codex | antigravity | claude |
|---|---|:---:|:---:|:---:|
| `model` | 문자열 | O | O | O |
| `effort` | 문자열 | O | 불가 | 불가 |
| `sandbox` | codex는 문자열, antigravity는 bool, claude는 권한 모드 문자열 | O | O | O |
| `max_tokens` | 0 이상의 정수 | 불가 | O | 불가 |
| `timeout_ms` | 0 이상의 정수 | O | O | O |
| `cwd` | 문자열 | O | O | O |
| `mcp` | 문자열(서버 이름을 쉼표로 구분) | O | O | 불가 |

- 표에 없는 키나 "불가" 칸의 키를 내장 러너 역할에 쓰면 `CCP-ROLE-002`가 나오며, `action`에 그 러너가 받는 키 목록이 있습니다. 선언 러너에서는 `model`, `timeout_ms`, `cwd` 외의 문자열·숫자 키가 템플릿 변수가 됩니다.
- bool 키는 `true`이면 플래그를 붙이고 `false`이면 붙이지 않습니다.
- `timeout_ms`는 5000에서 3600000 사이로 맞춥니다. 범위를 벗어난 값은 가까운 한계값으로 바뀝니다.
- `mcp`를 쓰면 호출마다 해당 CLI의 MCP 서버 등록 목록을 확인하고, 등록되지 않았거나 비활성이면 `CCP-MCP-001`입니다.
- `task`, `job_id`, `background`, `fallback_claude`, `args`, `job_dir`는 역할에 쓸 수 없습니다. 과제와 `--background`는 명령행으로 주고, `fallback_claude`는 역할이 아니라 메인 에이전트가 정합니다.
- 프로젝트 파일의 역할에는 `sandbox`를 쓸 수 없습니다([보안](#보안) 참고).

명령행에 준 값이 역할의 값보다 우선합니다. `/ccp:role review <과제> --model sonnet`처럼 `--model`을 주면 역할의 `model`을 대신하고, `--cwd`와 `--timeout-ms`도 같습니다. 반대로 역할에 `true`로 적은 bool 값은 명령행에서 끌 수 없습니다.

포그라운드로 `/ccp:role`을 호출하면 `role-rescue` 서브에이전트가 `--timeout-ms 540000`을 붙입니다(사용자가 `--timeout-ms`를 주면 그 값을 씁니다). 명령행 값이 우선하므로 이 경우 역할의 `timeout_ms`가 540000에 덮입니다. 역할의 `timeout_ms`를 그대로 쓰려면 `--background`로 호출하거나 `role-companion.mjs`를 직접 실행하십시오. 직접 실행한 포그라운드 호출은 `--timeout-ms`가 없으면 600000을 씁니다.

## 다중 대상

역할에 `runner` 대신 `targets`를 쓰면 한 과제를 여러 대상에 동시에 맡깁니다.

```json
"brainstorm": {
  "targets": [
    { "runner": "claude", "model": "haiku" },
    { "runner": "antigravity", "model": "my-agy-model" }
  ]
}
```

- 대상은 2개 이상 8개 이하입니다. 벗어나면 `CCP-ROLE-002`입니다.
- 다중 대상 역할에는 `targets` 외의 키를 쓸 수 없습니다. 각 대상은 `runner`와 그 러너의 키를 가진 객체이고, 선언 러너도 쓸 수 있습니다. 대상 안에 `targets`를 넣거나 다른 역할을 참조할 수는 없습니다.
- 모든 대상이 같은 과제를 받아 병렬로 실행됩니다. 대상마다 모델과 옵션이 다르므로 다중 대상 역할에는 `--model`을 줄 수 없고, 주면 `CCP-INVALID-001`로 거부되고 CLI는 실행되지 않습니다. `action`은 설정 파일에서 `targets`의 각 항목에 `model`을 적으라고 안내합니다. 명령행에서는 `--background`, `--timeout-ms`, `--cwd`만 받습니다.
- 결과는 envelope 한 장입니다. `summary`는 `fan-out N targets: K ok, M failed`로 시작하고 대상마다 한 줄이 이어지며, 전체가 500자 이하로 맞춰집니다. 성공한 대상은 `[러너/모델] 요약`, 실패한 대상은 `[러너] 오류 코드: 메시지` 형태입니다. `details.targets`에는 대상마다 `runner`, `model`, `ok`, `error_code`, `recovery`, `job_id`, `result_path` 일곱 개 키가 있습니다.
- `result_path` 파일에는 대상마다 자식의 요약 전문(자식이 이미 500자 이하로 자른 것), `job_id`, 자식의 `result_path`, 오류 코드가 있습니다. 500자를 넘는 응답은 자식의 `result_path`에 있습니다.
- 일부 대상만 실패하면 성공 envelope(종료 코드 0)이며 실패한 대상은 `details.targets`에 드러납니다. 모든 대상이 실패해야 `CCP-ROLE-004`입니다. 대상 하나가 실패했을 때 그 대상의 `recovery`가 `fallback_claude`이면 `details.targets`에는 `user_action_required`로 바꿔 싣고, 결과 파일의 대상별 본문에도 Claude로 다시 처리하라는 안내를 싣지 않습니다. 바뀌기 전의 원인은 대상의 `error_code`로 확인합니다. 한 대상만 가진 역할(`runner`를 쓴 역할)에는 이 변환이 없고, 직접 호출한 것과 같은 envelope이 그대로 돌아옵니다.
- 시간 제한은 전체에 하나가 적용되고, 대상마다 `min(대상의 timeout_ms, 전체 − 10000ms)`를 받습니다. 전체 시간은 `--timeout-ms`를 주지 않으면 600000ms입니다. 따라서 대상의 `timeout_ms`는 전체 시간에서 10000ms를 뺀 값을 넘을 수 없습니다. 그보다 길게 쓰려면 `--timeout-ms`를 함께 줍니다. 전체 시간이 15000ms보다 짧으면 `CCP-ROLE-005`입니다.
- 토큰 값은 성공한 대상의 합입니다.
- 같은 러너를 여러 대상에 쓰면 같은 CLI가 동시에 여러 개 실행됩니다. 같은 작업 디렉터리에서 쓰기 권한으로 실행하면 서로의 작업이 충돌할 수 있으므로 피하십시오. 이 조합이 안전한지는 확인하지 못했습니다.
- `--background`로 호출하면 역할 전체에 `job_id` 하나가 주어집니다. 대상마다의 job은 별도로 기록되고, 그 `job_id`는 결과의 `details.targets`에 있습니다. 포그라운드의 codex 대상은 job 기록을 남기지 않으므로 `job_id`와 `result_path`가 null입니다.
- 백그라운드로 호출한 다중 대상 역할의 모든 대상이 실패하면 job은 `failed`가 됩니다. 이때 `/ccp:role-result`는 `CCP-ROLE-004`가 아니라 결과 파일이 없다는 `CCP-JOB-004`를 돌려줍니다. 원인은 그 envelope의 `details.error`와 `/ccp:role-status`의 `details.error`에서 확인하며, 대상별 오류 코드가 `stderr_head`에 한 줄씩 있습니다. 포그라운드와 달리 `details.targets`는 조회 결과에 실리지 않습니다.

## claude 러너

`runner`에 `claude`를 쓰면 Claude Code CLI를 헤드리스(`claude -p`)로 실행합니다.

- 설치와 로그인은 `/ccp:claude-setup`으로 확인합니다. `ANTHROPIC_API_KEY`가 있거나 Claude 설정 디렉터리(`CLAUDE_CONFIG_DIR`, 기본 `~/.claude`)가 있어야 하고, 이어서 `claude auth status`의 종료 코드로 판정합니다. 출력에는 계정 정보가 들어 있을 수 있어 envelope과 job 파일에 옮기지 않습니다.
- 실행 파일은 환경 변수 `CCP_CLAUDE_BIN`, `~/.local/bin/claude`, PATH의 `claude` 순으로 찾습니다.
- 항상 `--safe-mode`로 실행합니다. 자식 세션이 훅, `CLAUDE.md`, 스킬, 플러그인, MCP를 읽지 않으므로 이 플러그인의 훅이 자식 세션에서 다시 도는 일을 막고 입력 크기도 줄입니다. 이 플래그는 끌 수 없습니다.
- `sandbox` 키가 Claude Code의 권한 모드입니다. `acceptEdits`, `auto`, `bypassPermissions`, `manual`, `dontAsk`, `plan` 중 하나여야 하고 다른 값은 `CCP-ROLE-002`입니다. 적지 않으면 `--permission-mode manual`을 항상 넘깁니다. 사용자 설정의 기본 권한 모드(예: `auto`)와 무관하게 읽기는 되고 파일 쓰기와 셸 실행은 거부됩니다. 파일을 고치거나 명령을 실행해야 하는 역할은 전역 파일의 역할에 `sandbox` 값을 적으십시오. 어떤 모드가 충분한지는 사용하는 환경에서 확인하십시오. `sandbox`는 전역 파일의 역할에만 쓸 수 있습니다.
- 과제는 `--` 뒤에 전달하므로 `-`로 시작하는 과제도 옵션으로 읽히지 않습니다.
- 메인 세션과 같은 Anthropic 구독 한도를 씁니다. 안전 모드로도 호출 한 번에 입력이 약 19K 토큰 붙습니다(2.1.332에서 haiku로 측정. 안전 모드를 쓰지 않으면 약 63K였습니다). 한도에 닿으면 `CCP-CLAUDE-007`입니다. 호출 비용은 `details.cost_usd`로 확인합니다. 예시에 haiku를 쓴 것도 이 때문입니다.
- Claude Code의 내장 서브에이전트(Agent 도구)와 쓰임이 겹칩니다. 메인 컨텍스트를 분리하는 것만 필요하면 내장 서브에이전트로 충분할 수 있고, claude 러너는 역할마다 모델과 권한 모드를 설정 파일로 고정하거나 다중 대상에 섞어 쓸 때 의미가 있습니다.
- 동작은 claude 2.1.332에서 확인했고, 어댑터가 선언한 최소 버전은 2.0.0입니다. 그보다 낮거나 플래그를 인식하지 못하는 구버전은 `CCP-CLAUDE-005`입니다. 세션 시작 점검도 설치된 claude를 점검해 문제가 있으면 `/ccp:claude-setup` 안내를 보여 줍니다. 점검은 CLI마다 5초, 훅 전체 15초가 상한이므로 CLI 세 개가 모두 응답하지 않으면 훅 상한에서 잘릴 수 있습니다.

## 이미지 역할

이미지 전용 코드는 없습니다. 이미지 역할은 antigravity를 러너로 쓰는 평범한 역할입니다.

```json
"image": { "runner": "antigravity" }
```

```
/ccp:role image 단색 파란 원 그림을 이미지 생성 도구로 만들고, 저장된 파일 경로를 답에 적어 줘
```

CCP가 보장하는 것은 다음 세 가지입니다.

- 역할이 antigravity로 해석되고, 모델과 시간 제한 옵션이 `/ccp:antigravity-rescue`를 직접 호출했을 때와 같은 인자로 전달됩니다.
- agy가 종료 코드 0으로 한도 초과 문구를 내도 성공 envelope의 요약에 그 문구가 드러나며, 재시도나 다른 러너로의 대체는 없습니다.
- agy가 답에 이미지 경로를 적으면 그 문장이 요약 또는 `result_path` 본문으로 전달됩니다. CCP가 경로를 추출하거나 검증하지는 않습니다.

CCP가 보장하지 않는 것은 다음 다섯 가지입니다.

- 이미지 파일의 생성, 존재, 경로의 정확성. 과제 문구에 도구를 쓰라고 적어도 agy가 도구 대신 코드로 그림을 그릴 수 있습니다.
- 산출 위치. 도구로 생성한 이미지는 agy의 brain 디렉터리(`~/.gemini/antigravity-cli/brain/<대화 ID>/`)에 저장되는 것으로 관찰되었고 job 디렉터리가 아닙니다. 위치를 지정하는 플래그는 없습니다. 경로는 500자로 잘리는 요약에 없을 수 있으므로 `result_path` 파일의 본문에서 확인하십시오.
- 이미지 모델의 선택. 역할의 `model`은 응답을 이끄는 모델을 고르는 값이고, 이미지는 agy가 정한 별도 모델로 생성됩니다.
- 한도 초과의 종료 코드 판정. 한도를 넘어도 agy가 정상 종료할 수 있어 envelope이 성공으로 나올 수 있습니다. 요약의 문구를 읽고 판단하십시오.
- 이미지 한도의 소진 방지. 이미지 생성은 별도의 한도를 쓰며 5시간에 약 14건으로 추정됩니다. 이 수치는 추정이고, CCP가 호출 횟수를 세거나 막지는 않습니다.

## 보안

규칙은 다음과 같습니다.

- **프로젝트 파일의 역할은 `sandbox` 키를 가질 수 없습니다.** 다중 대상 역할의 각 대상도 같습니다. 있으면 `CCP-ROLE-002`로 거부되고 CLI는 실행되지 않습니다. `message`에 프로젝트 파일 경로와 역할 이름, 키가 나옵니다. 저장소에 들어 있는 설정 파일이 `codex`의 `danger-full-access`나 `claude`의 `bypassPermissions` 같은 권한 상승을 정하지 못하게 하려는 규칙입니다. 쓰기 권한이 필요한 역할은 전역 파일(`~/.claude/ccp.json`)에 두십시오.
- 프로젝트 역할이 같은 이름의 전역 역할을 `sandbox` 없이 덮어쓰면 실행은 되지만 권한 값이 사라집니다. 러너의 기본 권한으로 실행됩니다.
- 전역 파일에 권한을 올리는 값을 적는 것은 허용되지만 신중히 정하십시오. 특히 `codex`와 `danger-full-access`, `claude`와 `bypassPermissions`의 조합은 위임된 CLI가 확인 없이 파일을 고치고 명령을 실행할 수 있게 합니다. antigravity 역할은 직접 호출과 같이 기본으로 `--dangerously-skip-permissions`를 붙입니다([시작하기](./getting-started.md) 참고).
- 프로젝트 파일은 저장소에 커밋하면 저장소를 받은 모든 사람에게 적용됩니다. 신뢰하지 않는 저장소를 열 때는 `.claude/ccp.json`의 내용을 먼저 확인하십시오. 프로젝트 역할도 러너, 모델, `cwd`, `mcp`를 고를 수 있고 전역에 선언된 러너를 이름으로 부를 수 있습니다. 프로젝트 역할은 전역 선언 러너의 모든 자리표시자 값도 정할 수 있으므로, 권한이나 접근 범위를 좌우하는 값은 자리표시자로 열지 마십시오.
- 허용 목록(`permissions.allow`)에 올리는 패턴은 `role-companion.mjs *` 하나뿐입니다. 내부 진입점(`role/target.mjs`, `role/fanout.mjs`)은 해석이 끝난 러너 정의를 명령행으로 받아 전역 설정 검사 없이 실행하므로 허용 목록에 올리지 마십시오.
- 설정 파일과 과제에 비밀 값을 적지 마십시오. 과제와 선언 러너의 역할 값은 CLI를 실행하는 호스트의 프로세스 목록에 보일 수 있습니다.

## 조회와 취소

- `/ccp:role-status <job_id>`는 진행 상태를, `/ccp:role-result <job_id>`는 완료된 결과의 요약과 `result_path`를 돌려줍니다. 두 커맨드는 설정 파일을 읽지 않고 job 기록에 적힌 `mode`로 어댑터를 고르므로, 접수 뒤에 설정을 고치거나 지워도 조회됩니다.
- 접수 시점에 역할이 해석되므로, `--background`로 접수한 뒤 설정을 고쳐도 이미 접수된 job은 접수 시점의 값으로 실행됩니다.
- 같은 job을 `/ccp:codex-status`나 `/ccp:antigravity-status` 같은 CLI별 커맨드로 볼 수 있는 것은 codex와 antigravity를 러너로 쓴 역할뿐입니다. 어느 러너의 job이든 `/ccp:role-status`로 볼 수 있습니다.
- 슬래시 취소 커맨드는 없습니다. 백그라운드 job을 취소하려면 `node "${CLAUDE_PLUGIN_ROOT}/scripts/role-companion.mjs" cancel <job_id>`를 실행합니다.
- 결과 파일은 기본으로 `<프로젝트 루트>/_workspace/_jobs/<job_id>/result.md`입니다(환경 변수 `CCP_JOBS_DIR`로 job 위치를 바꿀 수 있습니다). `result_path`가 가리키는 디렉터리가 job 디렉터리이고, 선언 러너의 `{job_dir}`도 같은 디렉터리입니다. 포그라운드의 codex는 job 기록을 남기지 않으므로 `result_path`가 null일 수 있습니다.

## 오류 코드

이 기능이 추가한 오류 코드는 15개입니다. 각 코드의 원인과 대응은 [문제 해결](./troubleshooting.md)에도 있습니다.

| 코드 | 원인 | 다음 행동 | recovery |
|---|---|---|---|
| `CCP-ROLE-001` | 설정 파일을 읽지 못했습니다(읽기 실패, JSON 오류, 최상위가 객체가 아님) | 메시지의 파일을 고치거나 지우고 다시 실행합니다. 다른 쪽 파일로 대신 실행하지 않습니다 | user_action_required |
| `CCP-ROLE-002` | 역할 정의가 잘못되었습니다. 역할 이름 누락·위반, 정의되지 않은 역할, 알 수 없는 최상위 키·역할 키, 형식 위반, 프로젝트 역할의 `sandbox`, 자리표시자 값 누락 등입니다 | `message`의 파일과 키를 고칩니다. 정의되지 않은 역할이면 `action`의 역할 목록을 확인합니다 | user_action_required |
| `CCP-ROLE-003` | 프로젝트 파일에 `runners`가 있습니다 | 선언을 전역 파일로 옮깁니다 | user_action_required |
| `CCP-ROLE-004` | 다중 대상 역할의 모든 대상이 실패했습니다 | `details.targets`에서 대상별 코드와 `recovery`를 보고 필요한 대상을 다시 실행합니다 | user_action_required |
| `CCP-ROLE-005` | 다중 대상 결과를 읽지 못했거나 전체 시간 제한이 15000ms보다 짧습니다 | 다시 시도합니다. `--timeout-ms`가 15000 미만이면 늘립니다 | retry |
| `CCP-RUNNER-001` | 선언 러너가 0이 아닌 코드로 끝났습니다 | `details.stderr_head`를 확인하거나 같은 인자로 CLI를 직접 실행해 봅니다 | retry |
| `CCP-RUNNER-002` | 선언 러너를 시작하지 못했습니다 | 전역 파일의 `bin`이 절대 경로이거나 PATH의 명령이고 실행 가능한지 확인합니다 | user_action_required |
| `CCP-CLAUDE-001` | claude CLI 실행이 실패했습니다(분류되지 않은 실패) | `details.stderr_head`를 확인하고 다시 시도합니다 | retry |
| `CCP-CLAUDE-002` | claude CLI의 JSON 출력을 읽지 못했습니다 | `details.stdout_head`를 확인하고 다시 시도합니다 | retry |
| `CCP-CLAUDE-003` | 선택한 claude 모델을 쓸 수 없습니다 | 역할이나 `--model`의 모델을 바꿉니다 | user_action_required |
| `CCP-CLAUDE-004` | claude CLI가 설치되어 있지 않습니다 | Claude Code를 설치하고 PATH를 확인한 뒤 `/ccp:claude-setup`을 실행합니다 | user_action_required |
| `CCP-CLAUDE-005` | claude CLI 버전이 너무 낮습니다 | Claude Code를 갱신하고 `/ccp:claude-setup`을 실행합니다 | user_action_required |
| `CCP-CLAUDE-006` | claude 인증이 없거나 유효하지 않습니다 | `claude auth login`을 실행하거나 `ANTHROPIC_API_KEY`를 설정하고 `/ccp:claude-setup`을 실행합니다 | user_action_required |
| `CCP-CLAUDE-007` | claude 사용 한도에 닿았습니다 | 한도가 풀릴 때까지 기다리거나 다른 러너의 역할을 씁니다 | user_action_required |
| `CCP-AG-003` | antigravity가 선택한 모델을 인식하지 못했습니다. `agy models`가 보여 주는 이름 중에도 실행에서 거부되는 것이 있습니다 | `agy models`로 이름을 확인하고 `--model`이나 역할의 `model`을 고칩니다. 거부된 호출의 job 기록(`/ccp:role-status`의 `details.error.stderr_head`)에 실행이 받아들이는 이름 목록이 있으니 그 이름으로 바꿉니다 | user_action_required |

이 기능에서도 시간 초과는 `CCP-TIMEOUT-001`, 플래그 거부는 `CCP-INVALID-001`, job 조회 실패는 `CCP-JOB-*`를 씁니다.

## 제한 사항

- Windows의 홈 경로에서 설정 파일을 읽는지는 확인하지 못했습니다.
- 역할의 bool 값은 명령행에서 끌 수 없습니다.
- 포그라운드 `/ccp:role`에서는 역할의 `timeout_ms`가 서브에이전트가 붙이는 540000에 덮입니다. 백그라운드, 직접 호출, 다중 대상의 대상별 `timeout_ms`에는 적용됩니다.
- 다중 대상 역할의 과제와 대상 정의는 집계기 프로세스의 인자 하나로 전달됩니다. Linux에서는 인자 하나가 128KB를 넘을 수 없으므로 아주 긴 과제는 실패할 수 있습니다. 내장 러너도 과제를 인자로 받으므로 같은 종류의 한계가 있습니다.
- 다중 대상의 과제와 선언 러너의 역할 값은 같은 호스트의 프로세스 목록에 보일 수 있습니다.
- 백그라운드 다중 대상 job을 취소하면 대상별 job 기록이 이후 정리 과정에서 실패로 표시될 수 있습니다.
- claude 러너의 자식 세션이 `role-companion.mjs`를 다시 호출하는 경로는 권한을 올린 역할에서 열릴 수 있습니다. 기본 권한(`manual`)에서는 셸 실행이 거부되는 것을 확인했으므로 이 경로도 막힙니다.
- claude 러너는 같은 구독 한도를 쓰며 호출마다 약 19K 토큰의 고정 입력이 붙습니다.
- 이미지 역할의 보장 범위는 [이미지 역할](#이미지-역할)에 적은 것까지입니다.
- 설정 파일의 형식은 최상위 키가 닫혀 있고 모르는 키는 오류입니다. 조용히 무시하는 키는 없습니다.
