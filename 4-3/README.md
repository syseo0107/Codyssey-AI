# 소셜 콘텐츠 생성 워크플로우

주제 하나를 입력하면 인스타그램, 블로그, X 문안과 대표 이미지를 만들어 노션에 저장하는 n8n 워크플로우입니다. AI가 쓴 글을 코드로 검사하고, 기준에 못 미치면 최대 3번까지 다시 만듭니다.

<img src="결과물/워크플로우실행성공.png" alt="노드 21개가 모두 성공한 n8n 실행 화면" width="760">

## 한눈에 보기

```mermaid
flowchart TD
  I["폼 입력<br>주제, 보는 사람, 톤, 버전"] --> P["입력 정리<br>프롬프트 4개 준비"]
  P --> IG["인스타그램 문안"]
  IG --> BL["블로그 글"]
  BL --> TW["X 게시글"]
  TW --> IP["이미지 프롬프트"]
  IP --> IMG["Gemini로<br>대표 이미지 생성"]
  IMG --> UP["노션에 이미지 업로드"]
  UP --> DB[("노션 DB에 4행 저장")]
```

문안 3종과 이미지 프롬프트는 단계마다 아래 검사를 거칩니다.

```mermaid
flowchart LR
  G["AI가 생성"] --> C{"코드로 검사<br>글자 수, 해시태그, 형식"}
  C -->|통과| N["다음 단계"]
  C -->|기준 미달, 3번 미만| G
  C -->|3번째도 미달| W["실패 사유를 적어 저장<br>사람이 확인"]
  W --> N
```

## 실행 결과

입력: 겨울철 집에서 하는 10분 운동

| A 버전 (친근한 톤) | B 버전 (전문적인 톤) |
| --- | --- |
| <img src="결과물/대표이미지.png" alt="A 버전 대표 이미지" width="360"> | <img src="결과물/대표이미지_B.png" alt="B 버전 대표 이미지" width="360"> |
| 4개 모두 첫 시도에 통과, 16.9초 | 4개 모두 첫 시도에 통과, 25.5초 |

- 생성된 글: [인스타그램](결과물/인스타그램.md), [블로그](결과물/블로그.md), [X](결과물/X_트위터.md)
- 저장된 화면: [노션 페이지 캡처](결과물/협업도구페이지.png), [노션 보기 전용 링크](https://uxdbea8.notion.site/4235468e9d9b80ee85b4d789b64dc63b)

## 코드에서 볼 곳

```mermaid
flowchart LR
  PR["prompts.js<br>프롬프트"] --> B["build-workflow.js"]
  CK["check.js<br>검사 코드"] --> B
  CO["pipeline-core.js<br>노션 변환"] --> B
  B --> J["워크플로우내보내기.json<br>n8n에서 실행"]
  PR --> T["pipeline-test.js<br>내 컴퓨터에서 시험"]
  CK --> T
  CO --> T
```

n8n과 로컬 시험이 같은 프롬프트와 검사 코드를 씁니다.

| 보고 싶은 것 | 파일 |
| --- | --- |
| 글자 수, 해시태그, 형식 검사 | [tools/check.js](tools/check.js) |
| 워크플로우 파일을 만드는 코드 | [tools/build-workflow.js](tools/build-workflow.js) |
| 전체 과정을 로컬에서 시험하는 코드 | [tools/pipeline-test.js](tools/pipeline-test.js) |
| n8n에서 가져올 파일 | [워크플로우내보내기.json](워크플로우내보내기.json) |
| 프롬프트를 고친 과정 | [프롬프트템플릿.md](프롬프트템플릿.md) |
| 프롬프트 버전별 응답 원본 | [시험기록/](시험기록) |

노드별 설명, 설치 방법, 실패 기록, 한계는 [워크플로우설명.md](워크플로우설명.md)에 있습니다.

## 사용한 도구

n8n, JavaScript(Node.js), Codyssey API(`gpt-5.4-mini`), Gemini API(`gemini-3.1-flash-image`), Notion API
