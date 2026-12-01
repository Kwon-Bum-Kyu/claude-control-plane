# 시작하기

CCP의 소개와 CCP가 해결하는 문제는 [README](../../README.md)에서 확인할 수 있습니다. 이 문서에서는 Antigravity CLI와 Codex CLI를 설치하고 인증한 뒤 첫 위임을 실행하는 방법을 설명합니다.

## 사전 조건

- Node.js 20.19 이상(22 계열은 22.7 이상)이 필요합니다. 훅 3종과 감사 스크립트가 `.js` 확장자에 ESM 구문을 쓰므로 Node의 모듈 자동 감지 기능을 이용합니다.
- Antigravity CLI(`agy`)는 1.0.0 이상이어야 합니다.
- Codex CLI는 0.122.0 이상이어야 합니다.
- Antigravity 위임을 사용하려면 `agy`를 대화형으로 한 번 실행해 로그인하거나 `ANTIGRAVITY_API_KEY` 환경 변수를 설정해야 합니다.
- Codex 위임을 사용하려면 `codex login`으로 ChatGPT 계정 인증을 마쳐야 합니다.
- `setup` 커맨드는 Node.js 메이저 버전만 검사합니다. 위에 적은 20.19와 22.7은 패치 단위 권장값이며, 코드는 패치 버전까지 강제 검사하지 않습니다.

플러그인 설치 방법(마켓플레이스 등록, 설치, 재적재 명령)은 [README](../../README.md)를 참고합니다.

## CLI 설치와 인증

### Antigravity CLI

다음 명령으로 설치합니다.

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

설치 후 `~/.local/bin`이 `PATH`에 포함되어 있는지 확인하십시오. 인증 방법은 두 가지입니다.

- `agy`를 대화형으로 한 번 실행해 로그인합니다.
- `ANTIGRAVITY_API_KEY` 환경 변수를 설정합니다.

### Codex CLI

다음 중 하나로 설치합니다.

```bash
brew install codex
```

```bash
npm install -g @openai/codex
```

`codex login`으로 ChatGPT 계정에 로그인합니다. `codex login status`로 로그인 상태를 확인할 수 있습니다. CCP는 이 명령을 내부적으로 재사용해 인증 여부를 판단합니다.

## 설치 확인

설치와 인증을 마친 뒤 [README](../../README.md)의 '설치' 절에 있는 두 setup 커맨드로 상태를 확인합니다. setup이 어떤 순서로 무엇을 확인하는지, 그리고 rescue 호출 전의 인증 확인과 무엇이 다른지는 [문제 해결](./troubleshooting.md) 문서의 'setup이 확인하는 것' 절에서 확인할 수 있습니다.

## 첫 위임

위임은 포그라운드와 백그라운드 두 방식으로 실행할 수 있습니다.

### 포그라운드 위임

```text
/ccp:antigravity-rescue "이 로그 파일을 요약해줘"
```

동기 방식으로 실행합니다. 완료되면 요약과 결과 파일 경로를 담은 응답을 바로 돌려받습니다. 플래그 전체 목록과 의미, 응답 형식은 [슬래시 커맨드](./slash-commands.md)를 참고합니다.

### 백그라운드 작업

```text
/ccp:antigravity-rescue "이 로그 파일을 요약해줘" --background
```

`--background`를 붙이면 작업 식별자를 담은 응답을 바로 받고, 작업은 별도 프로세스에서 계속 진행됩니다. 다음 두 커맨드로 진행 상태와 결과를 확인합니다.

```text
/ccp:antigravity-status <job_id>
/ccp:antigravity-result <job_id>
```

`status`는 작업이 끝났는지 확인합니다. `result`는 작업이 끝난 뒤 요약과 결과 파일 경로를 가져옵니다. 두 커맨드의 인자와 응답 형식은 [슬래시 커맨드](./slash-commands.md)를 참고합니다.

### 코드 리뷰 위임

```text
/ccp:codex-rescue "이 변경 사항의 diff 를 검토하고 잠재적인 버그를 찾아줘"
```

Codex는 코드 리뷰, 버그 조사, diff 분석에 강합니다. `--effort`는 Codex 전용 플래그이고, `--model`·`--sandbox`·`--cwd`는 두 CLI가 모두 받습니다(`--sandbox`의 동작은 다릅니다). 각 플래그의 의미는 [슬래시 커맨드](./slash-commands.md)를 참고합니다.

### 역할로 위임

러너와 모델, 권한 수준을 호출할 때마다 적는 대신 이름을 붙여 두려면 `ccp.json`에 역할을 정의합니다. 전역 파일(`~/.claude/ccp.json`)과 프로젝트 파일(`.claude/ccp.json`)에 둘 수 있습니다. `review`라는 역할을 정의했다면 다음처럼 호출합니다.

```text
/ccp:role review "이 변경 사항의 diff 를 검토하고 잠재적인 버그를 찾아줘"
```

첫 단어가 역할 이름이고 그 뒤 전체가 과제입니다. 역할은 Codex, Antigravity, Claude CLI(`claude`), 직접 선언한 CLI 중 하나를 가리키거나 여러 대상을 한꺼번에 가리킬 수 있습니다. Claude CLI를 러너로 쓰려면 먼저 `/ccp:claude-setup`으로 설치와 로그인 상태를 확인합니다. 설정 파일의 형식과 역할 키, 다중 대상은 [역할 설정](./roles.md) 문서를 참고합니다.

## 설정과 보안

### 환경 변수

| 변수 | 용도 |
|------|------|
| `CCP_JOBS_DIR` | job 저장 디렉터리를 절대 경로로 강제 지정합니다. 다른 어떤 경로 판단보다 우선합니다. |
| `CLAUDE_PROJECT_DIR` | 프로젝트 루트를 판단하는 1순위 값입니다. |
| `CLAUDE_PROJECT_ROOT` | 프로젝트 루트를 판단하는 2순위 값입니다. |
| `CLAUDE_PLUGIN_ROOT` | 플러그인 자체의 설치 경로입니다. job 경로 계산에는 쓰이지 않습니다. |
| `CCP_AGY_BIN` | `agy` 바이너리 경로를 재지정합니다. |
| `CCP_CODEX_BIN` | `codex` 바이너리 경로를 재지정합니다. |
| `CCP_CLAUDE_BIN` | `claude` 바이너리 경로를 재지정합니다. |
| `CCP_AGY_SKIP_PERMISSIONS` | `--dangerously-skip-permissions` 자동 부착을 끄는 옵트아웃 변수입니다. |
| `CCP_ENVELOPE_STRICT` | `1`이면 응답 형식 자체 검증에 실패했을 때 예외를 던집니다. 기본값은 표준 에러에 경고만 남기고 계속 진행하는 것입니다. |
| `ANTIGRAVITY_API_KEY` | Antigravity를 API 키 방식으로 인증합니다. |
| `CLAUDE_CODE_SESSION_ID` | Claude Code가 Bash 도구와 훅 프로세스에 넘기는 현재 세션 ID입니다. 백그라운드 job의 메타 정보에 호출한 세션의 식별자로 기록됩니다. 없으면 `CLAUDE_SESSION_ID`를, 그것도 없으면 부모 프로세스 ID를 씁니다. |
| `CLAUDE_SESSION_ID` | `CLAUDE_CODE_SESSION_ID`가 없을 때만 읽는 예전 이름입니다. |
| `CI` | 헤드리스 환경 신호 중 하나입니다. |
| `CLAUDE_CODE_NONINTERACTIVE` | 헤드리스 환경 신호 중 하나입니다. |
| `CLAUDE_CODE_ENTRYPOINT` | 헤드리스 환경 신호 중 하나입니다. 값이 있고 `cli`가 아니면 헤드리스로 판정합니다. |

### Antigravity 도구 권한 자동 승인

Antigravity 위임은 기본적으로 포그라운드와 백그라운드 호출 모두에 `--dangerously-skip-permissions`를 붙입니다. 이 플래그는 위임된 `agy` 모델이 여는 모든 도구 권한 요청을 자동 승인합니다. 비대화형 실행 모드에서는 요청에 응답할 사람이 없으므로 이 플래그가 없으면 도구가 필요한 작업은 모두 거부되고 실패합니다.

외부 네트워크에서 가져온 내용, 프로젝트 밖 파일, 직접 작성하지 않은 내용처럼 신뢰하지 않는 입력을 다룰 때는 `--sandbox` 플래그를 함께 사용하기를 권장합니다. 자동 승인된 도구 호출의 접근 범위를 제한합니다. `--sandbox`의 정확한 동작은 CLI마다 다르므로 자세한 내용은 [슬래시 커맨드](./slash-commands.md)를 참고합니다.

자동 승인을 완전히 끄려면 커맨드 호출 전에 환경 변수 `CCP_AGY_SKIP_PERMISSIONS`를 `0`으로 설정합니다. `false`나 `no`도 같은 뜻이며 대소문자를 구분하지 않습니다. 이렇게 설정하면 도구가 필요한 작업은 승인 대기 상태로 돌아가 실패합니다.

## 다음 문서

- [슬래시 커맨드](./slash-commands.md)
- [역할 설정](./roles.md)
- [라우터](./router.md)
- [아키텍처](./architecture.md)
- [문제 해결](./troubleshooting.md)
