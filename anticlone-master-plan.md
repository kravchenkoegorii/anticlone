# Мастер-план магистерского проекта: система обнаружения структурного сходства исходного кода

> Версия: 2.2
> Дата: 21 сентября 2026
> Статус: `IN_PROGRESS`
> Срез от 21 сентября 2026: Gate 0 и этапы 1–7 завершены, выполнялся этап 8.
> Текущий путь от загрузки до просмотра результатов и расположение кода описаны в [обзоре проекта](docs/project-overview.md).

## 1. Назначение документа

Этот файл описывает дорожную карту, критерии приёмки и план исследования для магистерской работы. Он объединяет и уточняет:

- `anticlone-project-plan.md` — продукт, архитектуру и инфраструктуру;
- `anticlone-algorithms.md` — алгоритмы и экспериментальную часть;
- `anticlone-ui-ux-plan.md` — информационную архитектуру и интерфейс.

Исходные документы сохраняются как подробные тематические заметки, но порядок работ, границы этапов, зависимости, точки приёмки и статус отслеживаются здесь.

## 2. Цель проекта

Разработать и исследовать многопользовательскую веб-систему, которая помогает преподавателю обнаруживать структурно похожие решения учебных заданий, показывает конкретные совпавшие фрагменты и объясняет вклад алгоритмов, но не выносит автоматический вердикт о плагиате.

Рабочая тема магистерской работы:

**«Разработка и исследование методов обнаружения структурного сходства исходного кода программ».**

Главный исследовательский вопрос:

**Как представление исходного кода и алгоритм сравнения влияют на точность, устойчивость к маскировке и вычислительную стоимость обнаружения сходства?**

## 3. Ожидаемый итог

К завершению проекта должны быть готовы пять связанных результатов:

1. Работающая локально система, запускаемая одной командой через Docker Compose.
2. Веб-интерфейс полного сценария: задание → загрузка → проверка → результаты → доказательства в коде.
3. Реализованный на Go набор сравниваемых алгоритмов для Type 1–3 code clones.
4. Воспроизводимый экспериментальный стенд с датасетом, метриками и зафиксированными результатами.
5. Материалы магистерской работы: текст, диаграммы, таблицы результатов, ограничения, демонстрационный сценарий и презентация.

## 4. Зафиксированные границы и решения

Эти решения считаются базовыми и меняются только отдельным согласованием.

### 4.1. Объём продукта

- Основной пользователь первой версии — преподаватель.
- Студент не создаёт аккаунт; автор работы хранится как метаданные submission.
- Один загружаемый ZIP соответствует одному заданию/batch; каждая папка студента внутри ZIP соответствует одной submission.
- Типичный batch содержит 30–40 submissions, целевой проверочный сценарий — 100 и более; фиксированного бизнес-лимита на число студентов нет.
- Система определяет сходство и предоставляет доказательства, но не объявляет плагиат.
- Основная версия анализирует одноязычные задания на JavaScript/TypeScript, Python, Java и Go.
- Первая версия не выполняет загруженный код.
- Для локального запуска и демонстрации достаточно Docker Compose; облачный deployment в обязательный scope не входит.
- Реальные студенческие работы отсутствуют: основной датасет генерируется специально для проекта и приближается к реальным учебным решениям.
- Основная область исследования — Type 1, Type 2 и Type 3 code clones.
- Type 4, CFG и PDG не реализуются; они описываются как дальнейшее развитие.
- Язык выбирается на уровне задания и одинаков для всех submissions внутри него; межъязыковое сравнение не требуется.
- C#, C, C++, Kotlin и другие языки добавляются позже через новые language adapters.
- Язык всего продуктового UI — английский: навигация, кнопки, формы, validation/error messages, статусы, подсказки и подписи в PDF/HTML/CSV. Пользовательские названия и данные студентов сохраняются в исходном виде.

### 4.2. Технологический стек

- Frontend: React, Vite, TypeScript, React Router, TanStack Query.
- UI: TanStack Table, Monaco Editor, Recharts, библиотека графов, resizable panels.
- Backend API: NestJS с Prisma ORM для доступа к PostgreSQL.
- Фоновый orchestration: отдельный NestJS process и BullMQ.
- Analysis service: Go, gRPC, Tree-sitter и language adapters для JavaScript/TypeScript, Python, Java и Go.
- Данные: PostgreSQL.
- Очередь и эфемерные события: Redis.
- Файлы и artifacts: MinIO локально через S3-compatible adapter.
- Realtime: SSE со snapshot/polling fallback.
- Локальная инфраструктура: Docker Compose и multi-stage Dockerfiles.

### 4.3. Граница BullMQ и Go

- Go не читает внутренние структуры BullMQ.
- BullMQ Worker работает в NestJS `analysis-orchestrator`.
- Orchestrator вызывает Go analyzers только через gRPC.
- Исходники и архивы не передаются в protobuf; Go получает S3 object keys и читает данные из object storage.
- Go analyzer остаётся stateless; durable state хранится в PostgreSQL и object storage.
- В MVP используется один Go binary с registry алгоритмов и несколько одинаковых реплик.

### 4.4. Принцип разработки

Разработка идёт вертикальными срезами. Первый технический результат — не набор изолированных сервисов, а минимальный путь:

`upload → safe ingest → Exact Hash → result persistence → SSE → pair view`.

После доказательства этого пути добавляются остальные алгоритмы и сложный UI. Такой порядок раньше выявляет ошибки контрактов, хранения, прогресса и повторного запуска.

### 4.5. Репозиторий, версии и инженерные стандарты

- Основной remote: `https://github.com/kravchenkoegorii/antiplagitarism`.
- README и публичное описание проекта пишутся на английском языке.
- В корне обязательны `README.md`, `LICENSE`, `.gitignore`, `.gitattributes`, `.editorconfig`, `.env.example` и документация запуска.
- Лицензия фиксируется отдельным файлом; default-рекомендация — MIT, если владелец не выберет другую.
- На момент scaffold выбираются актуальные stable/LTS-версии, а не prerelease/nightly: Node.js LTS, pnpm, TypeScript, NestJS, Prisma, React, Vite, Go, PostgreSQL, Redis и MinIO.
- Перед фиксацией версии проверяются официальные release notes, compatibility matrix и требования runtime.
- Точные версии закрепляются lock-файлами, Go modules, container tags/digests и отдельным `docs/technology-versions.md`.
- Для frontend и обоих NestJS processes обязательны ESLint и Prettier; CI запрещает warnings и непроверенное форматирование.
- Go-код проверяется `gofmt`, `go vet`, тестами и согласованным Go linter.

## 5. Области поставки

### 5.1. MVP продукта

- регистрация и вход;
- курсы и задания;
- batch upload одного ZIP с папками студентов и возобновляемая загрузка;
- безопасный streaming ingest ZIP;
- preview принятых и исключённых файлов;
- parsing и preprocessing для JavaScript/TypeScript, Python, Java и Go;
- восемь основных методов: Exact Hash, character n-gram, token n-gram, Winnowing, Greedy String Tiling, LCS, AST Subtree/Vector Similarity и Tree Edit Distance;
- all-pairs и inverted fingerprint candidate search;
- фоновые jobs, retries, cancellation и realtime progress;
- список пар, матрица сходства и side-by-side comparison;
- PDF, self-contained HTML и CSV export результатов;
- базовые права доступа, лимиты, audit-friendly логи и тесты.

### 5.2. Основная исследовательская версия

- экспериментальный Levenshtein baseline на ограниченных candidate fragments;
- дополнительная стратегия candidate generation;
- Hybrid Score;
- группировка похожих работ;
- генератор контролируемых мутаций;
- полный эксперимент точности, устойчивости и производительности.

### 5.3. После основной части, если остаётся время

- adapters для C#, C, C++, Kotlin или другого дополнительного языка;
- внешний baseline JPlag;
- облачный demo deployment;
- расширенные review workflows;
- дополнительные способы candidate search и clustering.

## 6. Целевая архитектура

```text
Browser / React
  ├─ REST + cookies ───────────────> NestJS API
  ├─ SSE progress <──────────────── NestJS API
  └─ multipart parts ─────────────> MinIO / S3

NestJS API
  ├─ PostgreSQL: users, domain state, runs, results
  ├─ Redis: BullMQ, rate limits, ephemeral progress
  ├─ MinIO/S3: upload sessions, bundles, artifacts, reports
  └─ BullMQ jobs ─────────────────> NestJS analysis-orchestrator

NestJS analysis-orchestrator
  ├─ owns pipeline, retry, cancellation and persistence
  └─ gRPC RunAnalysis stream ─────> Go analyzer replicas

Go analyzer
  ├─ ingest / normalize / tokenize / parse
  ├─ fingerprints / AST artifacts / candidate search
  ├─ comparison algorithms / aggregation
  └─ reads and writes versioned objects in MinIO/S3
```

## 7. Рабочие правила плана

### 7.1. Статусы

- `[ ]` — не начато;
- `[~]` — в работе;
- `[x]` — завершено и проверено;
- `[!]` — заблокировано;
- `[?]` — требуется решение владельца проекта.

### 7.2. Определение готовности любой задачи

Задача считается завершённой, только если:

- реализован согласованный scope;
- есть тесты соответствующего уровня;
- обработаны error, empty и retry states;
- обновлены контракты/схемы/документация;
- нет известных ошибок высокой критичности;
- результат воспроизводится из чистого окружения;
- зафиксированы ограничения и технический долг;
- выполнен указанный для этапа acceptance check.

### 7.3. Правила изменения scope

- Новая идея не добавляется внутрь текущего этапа без оценки влияния на критический путь.
- Опциональные функции не блокируют MVP и экспериментальную часть.
- Любое изменение алгоритма после фиксации test experiment отмечается новой версией; старые результаты не перезаписываются.
- Любая смена формата artifacts, protobuf или схемы БД сопровождается версионированием или миграцией.

---

## 8. Пошаговый план реализации

## Этап 0. Утверждение требований и исследовательского дизайна

**Цель:** убрать решения, которые позднее заставят переделывать загрузку, схему данных, эксперимент или диплом.

### Задачи

- [x] Подтвердить MVP, исследовательскую часть и список опциональных функций.
- [x] Не привязывать реализацию к календарному дедлайну; выполнять этапы подряд в концентрированном режиме после апрува.
- [x] Зафиксировать формат batch upload: один ZIP на задание, одна верхнеуровневая папка на submission студента.
- [x] Зафиксировать масштаб: обычно 30–40 submissions, целевой сценарий 100+, без жёсткого бизнес-лимита.
- [x] Зафиксировать deployment target: локальный Docker Compose, без обязательного публичного demo.
- [x] Зафиксировать источник датасета: самостоятельно сгенерированные реалистичные решения на JavaScript/TypeScript, Python, Java и Go плюс контролируемые мутации.
- [x] Зафиксировать язык будущего текста: украинский; написание отчёта сейчас не входит в ближайшую реализацию.
- [x] Зафиксировать определения `similarity`, `candidate`, `match`, `group`, `review decision` в `docs/research-protocol.md`.
- [x] Сформулировать проверяемые гипотезы и primary/secondary metrics.
- [x] Зафиксировать, какие решения являются исследовательским вкладом, а какие — инженерной поддержкой эксперимента.
- [x] Создать журнал архитектурных решений (ADR) и реестр рисков.

### Рекомендуемые значения по умолчанию

- Один ZIP соответствует одному заданию или одной пакетной загрузке нескольких групп.
- Каждая папка студента соответствует одной submission; имя папки становится внешним идентификатором автора.
- Допускается один общий wrapper-каталог, внутри которого находятся папки студентов.
- Массовая загрузка отдельных файлов вне папок не входит в основной MVP-flow.
- Исходный ZIP хранится 7 дней, если у задания не включено долгосрочное хранение.
- Основная шкала результата — `0..1`, а UI показывает проценты только как форматирование.
- Threshold не равен доказательству плагиата; он управляет очередью ручной проверки.
- Для несбалансированных классов основной метрикой качества сделать PR-AUC и F1, ROC-AUC оставить дополнительной.

### Результат этапа

- Зафиксированные пользовательские вводные Gate 0.
- Scope, готовый к явному утверждению.
- Набор ADR.
- Зафиксированный экспериментальный протокол верхнего уровня.
- Заполненные решения из раздела 14.

### Gate 0

К реализации переходим только после явного одобрения этого мастер-плана и открытых решений.

## Этап 1. Репозиторий, каркас и quality gates

**Зависит от:** Gate 0.
**Цель:** получить воспроизводимый пустой продукт с едиными правилами сборки.

### Предлагаемая структура

```text
apps/
  web/
  api/
  analysis-orchestrator/
services/
  analyzer-go/
packages/
  api-contracts/
proto/
  analysis/v1/
infra/
  docker/
experiments/
docs/
```

### Задачи

- [x] Проверить доступ и default branch репозитория `kravchenkoegorii/antiplagitarism`, затем клонировать/подключить именно его как основной remote.
- [x] Инициализировать структуру в существующем репозитории и определить branch/PR strategy, не перезаписывая его историю.
- [x] Создать pnpm workspace для TypeScript-приложений.
- [x] Создать Go module для analyzer.
- [x] Создать каркасы React, NestJS API, NestJS orchestrator и Go gRPC service.
- [x] Проверить официальные stable/LTS releases и создать `docs/technology-versions.md` с выбранными и проверенными версиями.
- [x] Настроить TypeScript strict mode и общий ESLint flat config.
- [x] Для frontend включить TypeScript, React Hooks и React Refresh lint rules.
- [x] Для NestJS включить TypeScript/Node rules и одинаковые правила для API и orchestrator.
- [x] Настроить общий Prettier config, `.prettierignore` и совместимость через `eslint-config-prettier`.
- [x] Добавить scripts `lint`, `lint:fix`, `format`, `format:check`, `typecheck` и запускать CI с нулём допустимых warnings.
- [x] Настроить Go format, vet, lint и race-aware tests.
- [x] Добавить `.editorconfig`, `.gitattributes`, `.gitignore`, `.dockerignore`, `.env.example`.
- [x] Подготовить английский `README.md`: problem, features, architecture, supported languages, eight algorithms, quick start, configuration, development, testing и limitations.
- [x] Добавить `LICENSE` и привести GitHub About description/topics в соответствие README.
- [x] Добавить общие команды `dev`, `build`, `lint`, `typecheck`, `test` и `compose`.
- [x] Поднять минимальный CI: lint, types, unit tests, build, container build.
- [x] Добавить проверку отсутствия секретов и уязвимых зависимостей.
- [x] Зафиксировать версии Node, package manager, Go, PostgreSQL, Redis и MinIO.
- [x] Настроить Dependabot или аналогичный контролируемый dependency update workflow без автоматических major upgrades.
- [x] Провести отдельный spike по Go bindings Tree-sitter и воспроизводимой Docker-сборке.

### Acceptance check

- Чистый checkout собирается без ручных действий.
- Все сервисы стартуют и отвечают на health checks.
- CI проходит на пустом каркасе.
- Версии toolchain зафиксированы.
- README написан на английском, LICENSE и repository metadata присутствуют.
- ESLint, Prettier и typecheck проходят отдельно для frontend, API и orchestrator.

## Этап 2. Контракты, состояния и модель данных

**Зависит от:** этапа 1.
**Цель:** спроектировать устойчивые границы до реализации бизнес-логики.

### Задачи

- [x] Описать REST API и единый формат ошибок.
- [x] Создать `proto/anticlone/analysis/v1` и настроить генерацию TypeScript/Go кода.
- [x] Зафиксировать `RunAnalysis(AnalysisRequest) returns (stream AnalysisEvent)`.
- [x] Добавить unary RPC для cancellation и standard gRPC health/readiness.
- [x] Определить versioning и backward-compatibility policy protobuf.
- [x] Определить SSE event schema, event ID, heartbeat, snapshot и reconnect semantics.
- [x] Спроектировать state machines для upload, ingestion, analysis run и jobs.
- [x] Определить idempotency keys для create/complete/retry/cancel операций.
- [x] Спроектировать database schema и индексы.
- [x] Создать общий `packages/database` с Prisma schema, generated client и migration/seed commands для NestJS API и orchestrator.
- [x] Оформить NestJS `PrismaModule`/`PrismaService`, transaction boundaries и mapping Prisma records в domain models.
- [x] Не давать Go analyzer прямой доступ к PostgreSQL: durable state сохраняет NestJS через Prisma.
- [x] Зафиксировать object storage key layout без email и других PII в ключах.

### Основные сущности

- `User`, `RefreshSession`;
- `Course`, `Assignment`;
- `Submission`, `SubmissionAuthor`, `SourceFile`;
- `UploadSession`, `UploadPart`;
- `IngestionManifest`, `ExcludedFile`;
- `AnalysisRun`, `AnalysisAlgorithmConfig`, `AlgorithmJob`;
- `ComparisonResult`, `AlgorithmScore`, `MatchedFragment`;
- `ReviewDecision`, `Report`, `AuditEvent`.

### Обязательные свойства модели

- Каждый объект имеет владельца или выводимую цепочку владения.
- Конфигурация запуска immutable после старта.
- Результат хранит версии parser, normalization, algorithm и parameters.
- Повторный запуск не перезаписывает предыдущий.
- Matched fragment хранит координаты обеих сторон и происхождение evidence.
- Review decision отделён от machine similarity score.

### Acceptance check

- Контракты генерируются в CI.
- Prisma migrations применяются к чистой БД, проверяются в CI и откатываются/исправляются по принятой migration policy.
- State transition tests запрещают невозможные переходы.
- Для каждого API/RPC события определён владелец durable state.

## Этап 3. Локальная инфраструктура и хранилища

**Зависит от:** этапов 1–2.
**Цель:** дать всем сервисам рабочее воспроизводимое окружение.

### Задачи

- [x] Настроить Docker Compose для web, API, orchestrator, analyzer, PostgreSQL, Redis и MinIO.
- [x] Добавить `minio-init` и buckets `raw-uploads`, `source-bundles`, `analysis-artifacts`, `reports`.
- [x] Настроить MinIO CORS для presigned browser upload.
- [x] Добавить named volumes и documented reset procedure.
- [x] Настроить migrations при старте контролируемым отдельным шагом.
- [x] Добавить startup, liveness и readiness checks.
- [x] Ограничить CPU/RAM analyzer в dev profile для раннего выявления проблем.
- [x] Реализовать конфигурационный слой S3-compatible storage.
- [x] Добавить structured logging с request/run/job IDs.
- [x] Добавить development override с hot reload.

### Acceptance check

- `docker compose up --build` поднимает весь стек одной командой.
- Restart отдельного контейнера не разрушает durable state.
- API, orchestrator и analyzer корректно сообщают readiness.
- Web не содержит секретных S3 credentials.

## Этап 4. Авторизация и базовая предметная модель

**Зависит от:** этапов 2–3.
**Цель:** создать безопасную многопользовательскую основу.

### Задачи backend

- [x] Реализовать `register`, `login`, `refresh`, `logout`, `me`.
- [x] Нормализовать email и обеспечить уникальность на уровне БД.
- [x] Хешировать пароль Argon2id с зафиксированными параметрами.
- [x] Реализовать короткий access token и rotation/revocation refresh sessions.
- [x] Хранить токены в `Secure`, `HttpOnly`, `SameSite` cookies.
- [x] Выбрать и реализовать CSRF-защиту для mutating endpoints.
- [x] Добавить rate limiting и generic login errors.
- [x] Реализовать CRUD courses и assignments.
- [x] Реализовать ownership guards на каждом запросе.
- [x] Добавить audit events для входа и критических действий.

### Задачи frontend

- [x] Создать design tokens, typography, темы и app shell.
- [x] Реализовать Register/Login и обработку сессии.
- [x] Реализовать Overview skeleton, Courses и Assignment workspace.
- [x] Добавить loading, empty, validation и forbidden states.

### Acceptance check

- Один пользователь не может прочитать или изменить данные другого.
- Refresh rotation, logout и истечение access token покрыты интеграционными тестами.
- Основной CRUD работает через UI и API.
- Проверены клавиатурная навигация и формы.

## Этап 5. Возобновляемая загрузка

**Зависит от:** этапов 3–4.
**Цель:** надёжно доставлять большие архивы напрямую в object storage.

### Backend

- [x] Создать upload session и S3 multipart upload.
- [x] Выдавать scoped presigned URLs для частей.
- [x] Реализовать list uploaded parts и обновление истёкших URLs.
- [x] Реализовать complete, abort и cleanup просроченных sessions.
- [x] Проверять размер, ETag/checksum и принадлежность upload session.
- [x] Сделать complete/cancel идемпотентными.
- [x] Зафиксировать лимиты и quotas до выдачи presigned URL.

### Frontend

- [x] Разбивать файл на части 8–16 MiB.
- [x] Загружать ограниченное число частей параллельно.
- [x] Показывать реально отправленные байты, скорость, ETA и состояния частей.
- [x] Реализовать pause, resume, retry, reconnect и cancel.
- [x] Сохранять upload ID и восстанавливать authoritative ETags из MinIO после reload.
- [x] Не считать upload завершённым до server-side verification.

### Тесты

- [x] Обрыв сети и восстановление.
- [x] Повторный complete request.
- [x] Истёкший presigned URL.
- [x] Повреждённая/неполная часть.
- [x] Одновременная загрузка нескольких архивов.
- [x] Превышение лимитов и отмена.

### Acceptance check

- Большой тестовый архив продолжается с отсутствующей части, а не загружается заново.
- После cancel не остаётся активного multipart upload.
- Пользователь не может завершить чужую upload session.

## Этап 6. Безопасный ingest, фильтрация и preview

**Зависит от:** этапа 5.
**Цель:** превратить raw archive в проверенные source bundles отдельных submissions.

### Согласованный поток

`UPLOADED → INGESTING → READY_FOR_REVIEW → CONFIRMED → READY_FOR_ANALYSIS`

Анализ не стартует до формирования manifest. После preview пользователь явно подтверждает найденные submissions и include/exclude overrides.

### Контракт структуры ZIP

- Один ZIP = одно задание/batch.
- Нормальная форма: `student-id/**` для каждой submission.
- Допустим один общий wrapper: `assignment-name/student-id/**`.
- Несколько учебных групп можно загрузить одним ZIP; уникальный submission ID строится независимо от отображаемого имени папки.
- Файлы в корне, неоднозначная вложенность и дубли имён не угадываются молча, а показываются в preview как предупреждения.
- Служебные каталоги архиваторов, например `__MACOSX`, исключаются системным правилом.

### Задачи

- [x] Потоково читать ZIP без постоянной полной распаковки.
- [x] Определять папки студентов по согласованному контракту direct-root или single-wrapper.
- [x] Поддержать batch из нескольких групп и не связывать техническую обработку с фиксированным числом submissions.
- [x] Защититься от Zip Slip, zip bomb и path ambiguity.
- [x] Ограничить compressed/uncompressed size, file count, depth, single-file size и compression ratio.
- [x] Не распаковывать вложенные архивы.
- [x] Определять бинарные данные, NUL bytes, encoding и повреждённые файлы.
- [x] Применять системные, языковые и пользовательские gitignore-подобные правила.
- [x] Исключать dependencies, VCS, IDE, build output, caches, binaries, generated/minified code.
- [x] На ingest проверять язык по extension; parser-backed validation выполнять через `LanguageAdapter` этапа 7, где доступны Tree-sitter parsers.
- [x] Проверять файлы против языка задания и не создавать cross-language comparison pairs.
- [x] Создавать `IngestionManifest` с причиной каждого исключения.
- [x] Строить отдельный versioned source bundle для каждой submission.
- [x] Считать checksum и экономию места.
- [x] Поддержать starter template и его отдельное хранение.
- [x] Реализовать UI preview с деревом и include/exclude overrides.
- [x] Настроить lifecycle raw upload по умолчанию.

### Acceptance check

- Набор злонамеренных ZIP fixtures отклоняется безопасно.
- Повторный ingest с теми же входами и версией правил даёт тот же manifest/checksum.
- В source bundle нет исключённых или неподдерживаемых файлов.
- UI показывает причину каждого исключения и итоговые размеры.

**Результат:** реализован синхронный безопасный вертикальный срез ingest; перенос выполнения в durable background job запланирован в этапе 8. Реальный browser smoke-test подтверждает поток upload → server verification → preview → override → source bundles → `READY_FOR_ANALYSIS`.

## Этап 7. Ядро Go analyzer и первый вертикальный срез

**Зависит от:** этапов 2, 3 и 6.
**Цель:** доказать полный путь анализа на самом дешёвом алгоритме.

### Внутренние интерфейсы analyzer

- `SourceBundleReader`;
- `Normalizer`;
- `Tokenizer`;
- `Parser`;
- `FeatureExtractor`;
- `CandidateGenerator`;
- `Comparator`;
- `Aggregator`;
- `ArtifactStore`;
- `ProgressReporter`.

### Задачи

- [x] Реализовать gRPC server, health, deadlines и cancellation.
- [x] Реализовать registry алгоритмов и capabilities.
- [x] Реализовать чтение source bundle из MinIO/S3.
- [x] Реализовать общий интерфейс `LanguageAdapter`: extensions, filters, tokenizer, normalization, parser, AST mapping и function boundaries.
- [x] Реализовать adapters для JavaScript/TypeScript, Python, Java и Go.
- [x] Подключить соответствующие Tree-sitter parsers с обработкой syntax errors.
- [x] Определить форматы versioned preprocessing artifacts.
- [x] Добавить compressed artifact writes; metadata/checksum и queryable projection сохраняет orchestrator на этапе 8 согласно границе durable-state ownership.
- [x] Добавить ограниченный LRU cache на analyzer.
- [x] Ограничить parallelism количеством CPU и memory budget.
- [x] Реализовать Exact Hash на нескольких representations.
- [x] Вернуть progress и final event через gRPC stream.
- [x] Сохранить объяснимый evidence в durable result artifact; `ComparisonResult` в PostgreSQL проецируется на этапе 8.

### Acceptance check

- Два идентичных normalized submissions дают точное совпадение.
- Изменение representation меняет artifact version и не использует несовместимый кеш.
- Cancellation останавливает вычисление и не публикует ложный success.
- Перезапуск analyzer не теряет durable state и artifacts.

**Результат:** Go analyzer читает source bundles из MinIO, проверяет и разбирает JavaScript/TypeScript, Python, Java и Go через Tree-sitter, выполняет детерминированный Exact Hash и сохраняет версионированный gzip artifact с evidence. Unit/race tests, реальный gRPC smoke-test и проверка artifact после перезапуска контейнера подтверждают acceptance check. PostgreSQL lifecycle и проекция результатов остаются ответственностью orchestrator этапа 8.

## Этап 8. Orchestration pipeline и realtime progress

**Зависит от:** этапа 7.
**Цель:** сделать вычисление надёжным, повторяемым и наблюдаемым.

### Pipeline

1. `INGEST_ARCHIVE`.
2. `PREPROCESS_SUBMISSION`.
3. `BUILD_CANDIDATES`.
4. `COMPARE_BATCH`.
5. `AGGREGATE_RESULTS`.

### Задачи

- [x] Создать BullMQ queues и отдельные concurrency settings.
- [x] Реализовать coarse-grained algorithm job без job на каждую пару; каждый из восьми алгоритмов получает весь набор submissions одним вызовом.
- [x] Передавать настраиваемый размер candidate batch в job configuration; C2 inverted index строит детерминированные candidate batches.
- [x] Делать job handlers идемпотентными: deterministic queue job ID, атомарный claim и upsert проекции результатов.
- [x] Реализовать retry/backoff и классификацию retryable/non-retryable errors.
- [x] Сохранять job/run progress в PostgreSQL; Redis использовать только для очереди и эфемерного cancellation signal.
- [x] Реализовать run cancellation, retry terminal run и `PARTIALLY_COMPLETED` при частичном успехе multi-algorithm fan-out.
- [x] Добавить worker ID, attempt, algorithm version, timestamps и duration.
- [x] Реализовать SSE endpoint с heartbeat, event IDs и reconnect.
- [x] При reconnect отдавать snapshot и продолжать с durable event ID.
- [x] Добавить polling fallback.

### Acceptance check

- [x] Exact Hash vertical slice проходит от upload до UI результата.
- [x] Restart orchestrator в середине запуска не создаёт дубликаты результатов: job подхватывается durable queue/recovery sweep.
- [x] Ошибка одного алгоритма переводит run в `PARTIALLY_COMPLETED`, если другие результаты пригодны.
- [x] UI не теряет прогресс после reload или SSE reconnect: snapshot + durable event IDs + polling fallback.

### Milestone 1 — технический vertical slice

Пользователь может создать задание, загрузить архив, подтвердить manifest, запустить Exact Hash и открыть доказательство совпадения.

## Этап 9. Алгоритмы MVP и candidate search

**Зависит от:** Milestone 1.
**Цель:** получить полезную рабочую систему и основу эксперимента.

### Представления кода

Все алгоритмы реализуются один раз над общими представлениями `TextDocument`, `TokenStream` и `SyntaxTree`. Language adapters для JavaScript/TypeScript, Python, Java и Go только производят эти представления. Сравнение выполняется внутри одного языка; параметры и thresholds могут иметь language-specific defaults.

- [x] Raw text.
- [x] Formatted/comment-free text.
- [x] Lexical tokens.
- [x] Blind normalization.
- [x] Consistent normalization.
- [x] AST без несущественной пунктуации.
- [x] Гранулярность project/file/function, где она применима.

### Алгоритмы

- [x] A1 Exact Hash.
- [x] A2 Character N-gram Jaccard.
- [x] A3 Token N-gram Jaccard.
- [x] A4 Winnowing Fingerprints.
- [x] A5 Greedy String Tiling с matched tiles и настраиваемым лимитом (1200 токенов по умолчанию).
- [x] A6 LCS с настраиваемым лимитом (600 токенов по умолчанию).
- [x] A7 AST Subtree Similarity по последовательностям Tree-sitter node kinds.
- [x] A8 Levenshtein approximation над последовательностью AST node kinds с настраиваемым лимитом (500 узлов по умолчанию).
- [x] Реализовать Levenshtein как дополнительный исследовательский baseline, не уменьшая обязательную восьмёрку.

### Candidate generation

- [x] C1 All-pairs как точный baseline.
- [x] C2 Inverted Fingerprint Index с deterministic pair order, порогом общих fingerprints, отсечением boilerplate и отдельной candidate-recall metric; all-pairs остаётся default baseline до добавления переключателя стратегии в UI.
- [x] Учитывать длину, минимальное число общих fingerprints и очень частый boilerplate.
- [x] Измерять candidate recall отдельно от качества comparator.

### Evidence и корректность

- [x] Возвращать независимые left/right file/line coordinates matched fragments, character/token offsets и точные token coordinates для Greedy String Tiling.
- [x] Хранить per-algorithm scores отдельно от overall score.
- [x] Создать golden fixtures для Type 1, Type 2 и локальных Type 3 изменений.
- [x] Добавить property tests для symmetry, bounds и determinism.
- [x] Проверить пустые, огромные, синтаксически неверные и смешанные проекты.
- [x] Проверить исключение starter template и массового boilerplate.
- [x] Версионировать defaults и parameters каждого алгоритма; сохранять их в БД, gRPC request и result artifact.

### Acceptance check

- Каждый score можно раскрыть до evidence или явно маркированного aggregate feature.
- Все scores лежат в `[0,1]`, детерминированы и симметричны там, где это требуется.
- Inverted index существенно уменьшает число полных сравнений на тестовом наборе, сохраняя измеримый candidate recall.

## Этап 10. Интерфейс MVP

**Зависит от:** этапов 4–9; часть экранов можно делать по утверждённым mock contracts.
**Цель:** дать преподавателю законченный исследовательский workflow.

### Подготовка

- [x] Перед frontend-реализацией установить и прочитать `web-design-guidelines`.
- [x] Установить и прочитать `vercel-react-best-practices`.
- [x] Зафиксировать design tokens и единую similarity/risk scale.

### Экраны

- [x] Зафиксировать английский как единственный UI locale MVP; не смешивать английские labels с украинскими или русскими системными сообщениями.
- [x] Overview: активные runs, ошибки, последние задания.
- [x] Courses и Assignments.
- [x] Assignment workspace: submissions, upload, runs, results, configuration.
- [x] Upload center и ingest preview.
- [x] Analysis run: jobs table, progress и live events с явным reconnect state.
- [x] Results Pairs.
- [x] Results Matrix heatmap.
- [x] Comparison workspace с двумя Monaco panels.
- [~] Переключение Original/Normalized/Tokens/AST: Original, Normalized и Tokens доступны в MVP; AST representation требует сохранения отдельного AST-артефакта.
- [x] Переход между matches и synchronized scroll: evidence-фрагмент открывает оба файла, подсвечивает точные диапазоны строк в Original view и синхронизирует прокрутку панелей.
- [x] Разложение score по алгоритмам.
- [x] Comments и review labels.
- [x] Persistent deep links на run; pair/file/algorithm/match context.
- [x] CSV export pairwise scores, per-algorithm scores и review metadata.
- [x] Self-contained HTML report с конфигурацией запуска и evidence.
- [x] PDF report с итоговой сводкой, подозрительными парами и ключевыми fragments.

### UX и производительность

- [x] Виртуализировать большие таблицы и списки: pair results используют TanStack Virtual и измеряют раскрытые строки.
- [x] Не пересортировывать активную jobs table неожиданно: порядок jobs сохраняется таким, каким его возвращает backend.
- [x] Не кодировать состояние только цветом: статусы всегда имеют текстовые labels.
- [x] Добавить keyboard navigation и focus management: нативный focus-visible и ArrowLeft/ArrowRight navigation для tablists.
- [x] Реализовать empty/loading/error/reconnecting/partial states.
- [x] Проверить светлую и тёмную темы: theme toggle сохраняет выбор в localStorage, учитывает системную тему при первом запуске и применяет контрастные tokens.
- [x] Сделать desktop-first layout с приемлемой tablet adaptation.

### Acceptance check

- За два клика от pair/matrix пользователь попадает к конкретным совпавшим строкам.
- UI объясняет, какой алгоритм и почему дал score.
- Reload любой глубокой ссылки восстанавливает тот же контекст.
- PDF/HTML/CSV export воспроизводит те же filters, scores и provenance, что видны в UI.
- Навигация, формы, статусы, ошибки, empty states и подписи exports написаны на английском; пользовательский контент не переводится.
- Основной путь проходит accessibility и frontend performance review.

### Milestone 2 — MVP продукта

Готов полный workflow для одноязычных заданий на JavaScript/TypeScript, Python, Java и Go: безопасная загрузка, восемь основных методов, realtime progress, матрица, сравнение исходников и PDF/HTML/CSV export.

## Этап 11. Надёжность, безопасность и масштабирование MVP

**Зависит от:** Milestone 2.
**Цель:** доказать, что система корректна не только на happy path.

### Безопасность

- [x] Составить threat model: auth, tenancy, archives, object keys, presigned URLs, denial of service (`docs/threat-model.md`).
- [ ] Проверить все IDOR/ownership paths.
- [~] Ограничить upload, run frequency, CPU time, memory и concurrency: upload/session/ZIP limits, run throttle, Compose CPU/memory caps для analyzer/orchestrator и timeout/concurrency defaults готовы; practical values подлежат нагрузочному тесту.
- [x] Защитить логи и ошибки от утечки кода, tokens и internal paths: structured logging redacts sensitive fields, suppresses long strings, omits stack traces and strips query strings from request paths.
- [ ] Проверить dependencies и container images.
- [x] Проверить security headers, cookie flags, CORS и CSRF: strict cookies/CSRF уже используются; явный origins allowlist, CSP, frame/referrer/type headers и production HSTS добавлены.
- [x] Добавить безопасное удаление assignment/run и связанные lifecycle rules: assignment очищает raw ZIP, source bundles, artifacts и reports после database cascade; terminal run удаляется только после завершения/cancel, CSRF-защиты, instructor authorization и audit event.

### Надёжность

- [x] Integration tests с реальными PostgreSQL, Redis и MinIO: compose инфраструктура поднята, миграции применены, полный `pnpm test` успешно пройден.
- [x] Contract compatibility check TypeScript ↔ protobuf ↔ Go: `pnpm contracts:check` regenerates both clients from the same proto and fails on a stale generated diff.
- [ ] End-to-end tests полного сценария.
- [ ] Failure injection: restart, timeout, partial storage failure, duplicate delivery.
- [ ] Проверить retry storms и dead-letter handling.
- [ ] Проверить повторную агрегацию и отсутствие duplicate results.

### Производительность

- [~] Создать performance datasets на 10, 30–40, 100 и увеличивающиеся объёмы до выявления практического предела локальной машины: deterministic generators для 10/40/100 доступны как `pnpm benchmark:datasets`; верхняя граница определяется замером на конкретной машине.
- [ ] Измерить ingest throughput, preprocessing time и artifact size.
- [ ] Измерить candidate count и compare throughput.
- [ ] Измерить peak memory и влияние числа Go replicas.
- [ ] Профилировать горячие участки и LRU cache hit rate.
- [ ] При необходимости разделить `light` и `heavy` queues без разделения кодовой базы.

### Acceptance check

- Нет известных critical/high security defects.
- Результаты не дублируются при at-least-once delivery.
- Зафиксирован поддерживаемый размер workload и известные деградации.
- Performance report воспроизводится одной командой.

## Этап 12. Датасет и экспериментальный стенд

**Зависит от:** интерфейсов этапа 7; может идти параллельно этапам 9–11.
**Цель:** исключить методологические ошибки до реализации всех исследовательских методов.

### Ground truth и данные

- [x] Создать собственный versioned synthetic corpus без реальных студенческих работ (`benchmarks/corpus-v1`).
- [~] Подготовить реалистичные задания для JavaScript/TypeScript, Python, Java и Go: базовые задания на поиск, CSV, ledger и обработку текста готовы; расширенный concurrent/service/UI набор — следующий шаг.
- [x] Для каждого задания создать несколько действительно независимых базовых решений с разной декомпозицией, именованием и control flow.
- [x] Использовать независимые решения одного задания как negative/hard-negative examples, а не случайный код разных предметных областей.
- [x] Добавить общий starter template и типичный boilerplate для проверки ложных совпадений.
- [x] Создать controlled positive pairs из базовых решений.
- [x] Реализовать воспроизводимые мутации с seed и журналом операций.
- [x] Зафиксировать происхождение каждого файла, specification/prompt, seed и историю преобразований.
- [x] Разделить train/validation/test по базовой работе и заданию, чтобы производные не попадали в разные splits.
- [~] Не подбирать threshold/weights на test split: split boundary и policy описаны; enforcement появится вместе с experiment runner.
- [x] Считать metrics отдельно по языкам и агрегировать macro-average без доминирования самого большого generated subset (`benchmarks/analysis/summarize-experiment.mjs`).

### Мутации

- [ ] Форматирование и комментарии.
- [ ] Blind rename и consistent rename.
- [ ] Изменение literals.
- [ ] Добавление/удаление выражений.
- [ ] Перестановка независимых функций.
- [ ] Замена `for`/`while`.
- [ ] Extract/inline function.
- [ ] Dead code insertion.
- [ ] Partial copying разной доли.
- [ ] Комбинации трансформаций и уровни силы.

### Experiment runner

Команда `pnpm experiment:compare` исполняет отдельный пилот на размеченных парах.
Состав вариантов и формат результатов описаны в [протоколе эксперимента](docs/research-protocol.md).

- [x] Описать experiment manifest: dataset version, split, algorithms, parameters, repetitions.
- [~] Записывать Git commit, image digest, parser/algorithm versions, seed и hardware profile: revision/seed/platform уже фиксируются; image digest и runtime versions будут добавлены в executor.
- [~] Измерять wall time, CPU time, peak memory, artifacts и число candidate pairs: поля предусмотрены в raw contract, actual executor — следующий шаг.
- [x] Экспортировать raw results без ручного копирования из UI.
- [x] Добавить sanity checks и resumable experiment execution: runner запрещает calibration на test split, проверяет corpus provenance и использует stable run ID.
- [x] Создать notebook/script только для анализа зафиксированных raw results.

### Метрики

- [x] Precision, Recall и F1 при зафиксированном threshold.
- [x] Precision-Recall curve и PR-AUC как основные для дисбаланса.
- [x] ROC-AUC как дополнительная метрика.
- [ ] False positives и false negatives по категориям.
- [ ] Robustness по типу и силе маскировки.
- [ ] Candidate recall и reduction ratio.
- [ ] Время, throughput, peak memory и масштабируемость.
- [ ] Confidence intervals или повторные измерения, где применимо.

### Acceptance check

- Один experiment manifest полностью воспроизводит pilot run.
- Нет leakage между validation и test.
- Каждая строка результата связана с dataset/algorithm/version/parameters.

## Этап 13. Исследовательская калибровка и комбинированный анализ

**Зависит от:** этапов 9 и 12.
**Цель:** поверх уже реализованных восьми методов добавить экспериментальные и комбинированные механизмы, не разрушив масштабируемость MVP.

### Дополнительные механизмы сравнения

В пилоте к плоскому AST Jaccard добавлены Jaccard по хешам упорядоченных поддеревьев
и точное расстояние редактирования упорядоченных деревьев по Zhang–Shasha.

Все восемь основных методов к началу этапа уже работают через четыре обязательных language adapters. Исключение допускается только для доказанного parser-specific ограничения и должно быть явно отражено в эксперименте.

- [x] X1 Levenshtein как дополнительный baseline: поддержан protobuf/analyzer/orchestrator, ограничен `levenshteinMaxRunes` и исключён из Hybrid Score восьми core methods.
- [x] H1 Hybrid Score с объяснением вклада восьми основных методов: versioned weighted mean использует только восемь core scores, а raw per-algorithm breakdown остаётся видимым.

### Candidate generation

- [x] C3 MinHash + LSH как третья обязательная стратегия.
- [x] C4 Token Prefix/Inverted Index оставить дополнительным, если позволяет срок: inverted fingerprints уже доступны как отдельная стратегия.
- [ ] Сравнить candidate recall, reduction ratio, время и память.

### Группы

- [x] Построить weighted similarity graph — исключено из утверждённого scope по решению автора проекта.
- [x] Реализовать connected components при threshold как объяснимый baseline — исключено вместе с graph similarity.
- [x] Сравнить hierarchical clustering и DBSCAN, если датасет даёт ground truth групп — исключено вместе с Groups scope.
- [x] Добавить Groups view после стабилизации pairwise результатов — исключено вместе с graph/groups scope.

### Калибровка

- [ ] Подобрать параметры и Hybrid weights только на validation split.
- [ ] Зафиксировать parameters до test experiment.
- [ ] Провести ablation study компонентов Hybrid Score.
- [ ] Не скрывать отсутствие evidence за одним overall percentage.

### Acceptance check

- Все методы используют общий входной artifact contract и общий benchmark harness.
- Дорогие методы имеют явные лимиты и не запускаются на all-pairs без фильтра.
- Hybrid Score превосходит или честно не превосходит лучший одиночный метод; отрицательный результат тоже документируется.

### Milestone 3 — исследовательская система

Готовы восемь основных сравнительных методов, три стратегии candidate generation, Hybrid Score и воспроизводимый experiment runner.

## Этап 14. Полный эксперимент и анализ результатов

**Зависит от:** Milestone 3.
**Цель:** получить финальные данные магистерской работы.

### Порядок

- [ ] Выполнить pilot experiment и проверить разумность метрик.
- [ ] Исправить только методологические/технические ошибки pilot.
- [ ] Заморозить dataset test split, versions, parameters и hypotheses.
- [ ] Запустить сравнение algorithms × representations × mutation types.
- [ ] Запустить candidate-generation experiment.
- [ ] Запустить scalability experiment.
- [ ] Запустить Hybrid ablation.
- [ ] Выполнить error analysis false positives/negatives.
- [ ] Рассчитать confidence intervals и практическую величину различий.
- [ ] Построить финальные графики и таблицы из raw results.
- [ ] Сохранить machine-readable results и reproducibility manifest.
- [ ] Повторить выбранные ключевые измерения для контроля стабильности.

### Обязательные ответы исследования

1. Какое представление лучше для каждого класса маскировки?
2. Какой одиночный метод даёт лучший баланс качества и стоимости?
3. Сколько кандидатов можно отбросить без неприемлемой потери recall?
4. Когда AST-based методы оправдывают дополнительную стоимость?
5. Улучшает ли Hybrid Score качество и насколько?
6. Какие ошибки остаются систематическими?

### Acceptance check

- Все опубликованные числа выводятся из сохранённых raw results.
- Test results не использовались для подбора параметров.
- Для выводов указаны ограничения датасета и внешней валидности.

## Этап 15. Отчёты и завершающие функции продукта

**Зависит от:** этапов 10 и 14.
**Цель:** дополнить уже существующий MVP-export исследовательскими сводками и подготовить продукт к демонстрации.

### Задачи

- [x] Финализировать Groups visualization — исключено вместе с graph/groups scope.
- [x] Добавить review decisions: `Reviewed`, `Expected similarity`, `Needs investigation` (с отдельным уровнем `Reviewed: suspicious`).
- [x] Добавить комментарии преподавателя: сохраняются вместе с reviewer decision в транзакции.
- [ ] Расширить CSV export финальными experiment/group fields без нарушения обратной совместимости.
- [ ] Дополнить self-contained HTML report исследовательской сводкой и группами.
- [ ] Финализировать PDF layout для демонстрации и будущей защиты.
- [x] Добавить report provenance: run ID, configuration, algorithm versions и timestamp присутствуют в CSV, HTML и PDF.
- [ ] Создать демонстрационный dataset и seed script.
- [ ] Проверить сценарий от чистого запуска до готового отчёта.

### Acceptance check

- Экспорт совпадает с данными UI и содержит версии алгоритмов.
- Demo не требует ручного исправления БД или storage.
- Отчёт использует нейтральную терминологию и не объявляет виновность.

## Этап 16. Финальная стабилизация и поставка

**Зависит от:** этапов 11, 14 и 15.
**Цель:** получить воспроизводимую release candidate.

### Задачи

- [ ] Заморозить scope release candidate.
- [ ] Выполнить полный unit/integration/contract/E2E/security/performance прогон.
- [ ] Выполнить frontend UX/accessibility/performance review.
- [ ] Проверить Docker images, SBOM/dependency reports и secret scan.
- [ ] Проверить backup/restore или documented data reset для demo.
- [x] Добавить README с architecture, setup, limits и troubleshooting.
- [x] Добавить runbook для stuck/failed runs.
- [x] Зафиксировать known limitations.
- [ ] Создать release tag и сохранить digests используемых images.
- [ ] Если нужен cloud demo — развернуть только после локальной release candidate.

### Acceptance check

- Новый пользователь запускает проект по README.
- Демонстрационный сценарий проходит из чистого состояния.
- Никакие секреты, персональные данные или закрытые исходники не входят в release artifacts.

### Milestone 4 — release candidate

Рабочий продукт, экспериментальные результаты и воспроизводимая среда готовы к использованию в магистерской работе.

## Этап 17. Текст магистерской работы и защита

**Зависит от:** основная работа начинается после этапа 14; во время реализации сохраняются только технические факты, источники и результаты.
**Цель:** после завершения продукта и эксперимента подготовить текст на украинском языке.

### Предлагаемая структура работы

1. Введение, проблема, цель, задачи и вклад.
2. Обзор code clone detection и существующих подходов.
3. Требования и архитектура системы.
4. Представления кода, нормализация и алгоритмы.
5. Реализация pipeline, хранения и интерфейса доказательств.
6. Дизайн эксперимента и датасет.
7. Результаты и их статистический анализ.
8. Ограничения, угрозы валидности и этические аспекты.
9. Выводы и дальнейшее развитие.

### Задачи

- [ ] До этапа 14 не писать полный отчёт; сохранять ADR, experiment manifests, raw results и ссылки на источники.
- [ ] После этапа 14 сформулировать украинской целью, задачи, гипотезы и границы работы.
- [ ] Собрать bibliography из сохранённых по ходу реализации источников.
- [ ] Зафиксировать related work и корректно отделить собственный вклад.
- [ ] После этапа 2 подготовить архитектурные диаграммы.
- [ ] После этапа 9 описать методы и implementation details.
- [ ] После этапа 12 описать dataset protocol до получения финальных результатов.
- [ ] После этапа 14 вставить автоматически построенные результаты.
- [ ] Написать threats to validity и limitations.
- [ ] Подготовить приложение с API/protobuf/schema/experiment manifest при необходимости.
- [ ] Проверить оформление, ссылки, нумерацию и требования университета.
- [ ] Подготовить презентацию, короткий demo script и ответы на ожидаемые вопросы.
- [ ] Провести минимум две репетиции защиты.

### Acceptance check

- Все ключевые утверждения опираются на источник или результат эксперимента.
- Числа в тексте совпадают с reproducible results.
- Вклад сформулирован без завышенных заявлений о выявлении плагиата.

---

## 9. Стратегия тестирования

### Unit tests

- domain transitions и guards;
- normalization/tokenization;
- algorithm primitives;
- archive path/limit validation;
- upload state and retry logic;
- score aggregation.

### Property-based и metamorphic tests

- score bounds;
- symmetry для симметричных методов;
- determinism при одинаковой версии и seed;
- форматирование/комментарии не снижают ожидаемый normalized score;
- добавление unrelated code не создаёт score выше определённых fixture expectations.

### Integration tests

- PostgreSQL migrations/repositories;
- Redis/BullMQ delivery и retries;
- MinIO multipart и object lifecycle;
- NestJS ↔ Go gRPC stream;
- source bundle и artifact round-trip.

### Contract tests

- REST schemas;
- protobuf compatibility;
- SSE events и snapshot;
- frontend parsing of errors/statuses.

### End-to-end tests

- регистрация → курс → задание → upload → ingest preview → analysis → comparison;
- resume upload;
- cancel/retry run;
- SSE reconnect;
- partial algorithm failure;
- tenant isolation.

### Security tests

- IDOR/authorization;
- CSRF/CORS/cookies;
- Zip Slip и zip bombs;
- presigned URL scope;
- rate/size/concurrency limits;
- dependency, image и secret scanning.

### Performance tests

- upload throughput;
- ingest throughput;
- preprocessing time и artifact size;
- all-pairs growth;
- candidate reduction/recall;
- analyzer replica scaling;
- AST/TED memory and timeout behavior.

## 10. Критический путь и допустимый параллелизм

Критический путь:

`Scope → contracts → storage → upload/ingest → Exact Hash vertical slice → MVP algorithms → results UI → experiment → thesis results`.

Работы, которые можно вести параллельно после фиксации контрактов:

- frontend screens на mock API и backend endpoints;
- dataset/mutation design и MVP algorithms;
- thesis related work и инженерная реализация;
- Docker/CI hardening и feature development;
- UI evidence mapping и algorithm fragment mapping.

Нельзя безопасно начинать раньше зависимости:

- финальный DB schema до state machines;
- полный UI результатов до evidence contract;
- Hybrid weights до validation dataset;
- test experiment до фиксации параметров;
- удаление raw uploads до согласования retention/audit требований.

## 11. Контрольные точки апрува

### Approval A — перед началом кода

- scope;
- upload contract;
- deployment target;
- dataset/privacy;
- сроки и приоритет MVP против research.

### Approval B — после contracts

- ER model;
- state machines;
- REST/protobuf/SSE contracts;
- object storage layout.

### Approval C — после vertical slice

- пригодность архитектуры;
- детализация progress/retry;
- evidence format;
- решение, расширять ли pipeline без переработки.

### Approval D — после MVP

- UI workflow;
- performance envelope;
- список обязательных advanced methods;
- финальный experiment protocol.

### Approval E — перед test experiment

- frozen split;
- frozen parameters;
- hypotheses и metrics;
- правила интерпретации.

### Approval F — перед release/защитой

- финальные функции;
- текст выводов;
- known limitations;
- demo package.

## 12. Основные риски и меры

### Scope слишком велик

Мера: сначала Milestone 1 и MVP на четырёх обязательных language families; языки сверх них, cloud и декоративный polish не блокируют исследование.

### Tree Edit Distance слишком дорогой

Мера: candidate filtering, function-level scope, size cap, timeout и отдельная очередь heavy jobs.

### Низкое качество или утечка данных в датасете

Мера: split по исходной работе/заданию, immutable manifests, validation-only tuning, анонимизация и provenance.

### Метрики выглядят хорошо из-за простых synthetic clones

Мера: hard negatives, комбинированные мутации, независимо созданные базовые решения и отдельный error analysis.

### Candidate search пропускает важные пары

Мера: сравнивать candidate recall с all-pairs baseline на наборах, где он вычислим.

### Архивы исчерпывают диск/память/CPU

Мера: streaming, жёсткие лимиты, quotas, lifecycle, temp cleanup и container limits.

### At-least-once jobs создают дубликаты

Мера: idempotency keys, unique constraints, immutable run config и транзакционная публикация состояния.

### SSE теряет события

Мера: durable snapshot в PostgreSQL, event IDs, heartbeat, reconnect и polling fallback.

### UI показывает процент без объяснения

Мера: обязательный evidence contract; overall score всегда раскрывается на algorithms и fragments.

### Академический результат зависит от недописанного продукта

Мера: experiment runner и алгоритмы не зависят от финального polish/export; thesis пишется по milestones.

## 13. Definition of Done всего проекта

Проект считается завершённым, когда одновременно выполнено следующее:

- [~] Полный основной сценарий работает из чистого Docker Compose окружения: full-stack readiness проверяется `pnpm compose:smoke`; user-flow E2E остаётся отдельным прогоном.
- [ ] Ingest и parsers для JavaScript/TypeScript, Python, Java и Go безопасны и покрыты adversarial fixtures.
- [ ] Реализованы и протестированы восемь основных сравнительных методов.
- [ ] Реализованы и сравнены минимум три candidate strategies.
- [ ] Каждый высокий score раскрывается до evidence.
- [ ] Run progress, cancellation, retry и partial completion работают после рестартов.
- [ ] Tenant isolation проверен интеграционно.
- [ ] Эксперимент воспроизводим из manifest и raw results.
- [ ] Гипотезы проверены без tuning на test split.
- [ ] Зафиксированы производительность, ограничения и threats to validity.
- [ ] README и demo dataset позволяют повторить сценарий.
- [ ] PDF/HTML/CSV exports совпадают с результатами UI и содержат provenance.
- [ ] Текст магистерской работы и презентация согласованы с фактической реализацией.

## 14. Подтверждённые решения и принятые defaults

1. **Темп:** календарные оценки не нужны; после апрува этапы выполняются подряд в концентрированном режиме.
2. **Batch format:** один ZIP соответствует одному заданию/batch; каждая папка студента внутри него — отдельная submission.
3. **Языки кода:** обязательны JavaScript/TypeScript, Python, Java и Go; конкретное задание одноязычное, cross-language detection не нужен. Алгоритмы реализуются один раз, языки подключаются adapters.
4. **Масштаб:** обычно 30–40 submissions, возможны несколько групп и 100+ submissions; фиксированного бизнес-лимита нет.
5. **Технические лимиты:** защитные лимиты размера, распаковки, памяти и CPU остаются конфигурируемыми, чтобы один архив не уронил локальную систему.
6. **Deployment:** обязательный target — Docker Compose; публичный cloud demo не нужен.
7. **Dataset:** реальных студенческих работ нет; создаём собственный реалистичный versioned corpus для JavaScript/TypeScript, Python, Java и Go плюс контролируемые clone mutations.
8. **External baseline:** JPlag остаётся опциональным и не блокирует собственные восемь методов.
9. **Export:** PDF, self-contained HTML и CSV входят в MVP и создаются вместе с results workflow.
10. **Язык работы:** будущий текст пишется на украинском; сейчас отчёт не пишем, но сохраняем технические evidence и результаты.
11. **Retention:** default остаётся 7 дней для raw ZIP, с возможностью изменить настройку задания.
12. **Repository/tooling:** работаем с `kravchenkoegorii/antiplagitarism`; README и description — на английском, NestJS использует Prisma, frontend/NestJS проходят ESLint и Prettier, версии — актуальные stable/LTS и зафиксированные.
13. **Отложенные языки:** C#, C и C++ пока не входят в реализацию или generated dataset.
14. **Приоритет:** сначала рабочий end-to-end путь и исследовательское ядро; cloud и дополнительный декоративный polish не блокируют основную поставку.
15. **Язык интерфейса:** продуктовый UI и системные/экспортные подписи — на английском; будущий текст магистерской работы остаётся украинским.

## 15. Первый шаг после апрува

После утверждения плана работа начинается с этапа 0 и короткого набора ADR. Затем создаётся каркас репозитория и минимальный vertical slice Exact Hash. До апрува никакая продуктовая реализация не начинается.
