# Мини-план магистерского проекта: антиплагиат исходного кода

Подробная UI/UX-структура зафиксирована в `antiplagiarism-ui-ux-plan.md`.

## 1. Рабочая тема

**«Разработка и исследование методов обнаружения структурного сходства исходного кода программ»**.

Цель продукта — многопользовательская веб-система, в которой преподаватели регистрируются, создают курсы и задания, загружают работы студентов и получают отчёт о подозрительно похожих решениях. Система показывает сходство, но не выносит окончательный вердикт о плагиате.

## 2. Основной пользовательский сценарий

1. Преподаватель регистрируется и создаёт курс и задание.
2. Загружает ZIP или отдельные файлы с решениями студентов.
3. Выбирает язык и алгоритмы анализа.
4. Система сохраняет файлы в MinIO/S3 и запускает фоновую проверку.
5. Пользователь в реальном времени видит стадии, прогресс и длительность каждой проверки.
6. После завершения открывает матрицу сходства, список подозрительных пар, группы похожих работ и построчный diff.
7. Результат можно экспортировать в PDF/HTML/CSV.

Основная версия поддерживает JavaScript/TypeScript, Python, Java и Go через отдельные language adapters и Tree-sitter-парсеры. Язык задаётся на уровне задания: все submissions внутри одного ZIP относятся к одному языку и сравниваются только между собой. Межъязыковое сравнение, например Go против Java, не требуется. C#, C и C++ пока не входят в реализацию.

Продуктовый интерфейс реализуется на английском языке: навигация, формы, кнопки, статусы, validation/error messages, пояснения алгоритмов и подписи PDF/HTML/CSV. Пользовательские названия курсов, заданий и студентов остаются в том виде, в котором их ввели. Украинский используется позже для текста магистерской работы, а не для UI MVP.

### Авторизация первой версии

- Регистрация: отображаемое имя/никнейм, email и пароль.
- Вход: email и пароль.
- Дополнительные методы OAuth, MFA и обязательная верификация email в MVP не входят.
- Email уникален и хранится в нормализованном виде; пароль хранится только как Argon2id-хеш.
- Сессия: короткоживущий access JWT и refresh JWT в `Secure`, `HttpOnly`, `SameSite` cookies.
- Минимальные операции: `register`, `login`, `refresh`, `logout`, `me`.

## 3. Исследовательская часть

Подробное описание методов вынесено в `antiplagiarism-algorithms.md`.

Исследовательский вопрос: **как представление исходного кода и алгоритм сравнения влияют на точность, устойчивость к маскировке и производительность обнаружения сходства?**

Сравниваемые методы:

1. Текстовые baseline: Levenshtein, символьные n-граммы, Jaccard/Cosine.
2. Token-based: нормализованные token n-граммы, Jaccard, Winnowing.
3. Поиск общих последовательностей: LCS и Greedy String Tiling.
4. AST-based: хеширование поддеревьев и Tree Edit Distance.
5. Комбинированный метод: взвешивание text, token и AST scores.

CFG и PDG не входят в реализацию и экспериментальную часть магистерского проекта. Они упоминаются только в разделе возможного дальнейшего развития.

Алгоритмы проверяются на изменениях: форматирование, удаление комментариев, переименование идентификаторов, перестановка функций, замена `for`/`while`, выделение функций, добавление мёртвого кода и частичное копирование.

Метрики: Precision, Recall, F1, ROC-AUC, false positives/negatives, время выполнения, пиковая память, масштабируемость и устойчивость к каждому виду маскировки. Все алгоритмы реализуются на Go и запускаются в одинаковых условиях для корректного сравнения.

## 4. Зафиксированный стек

- **Frontend:** React, Vite, TypeScript, React Router, TanStack Query, ESLint и Prettier.
- **UI анализа:** Monaco Editor/diff viewer, Recharts, граф связей на React Flow или D3.
- **Backend:** NestJS + Prisma ORM — REST API, простая email/password-авторизация, пользователи, курсы, задания, права доступа и orchestration; ESLint и Prettier обязательны.
- **Analysis service:** Go — gRPC-сервис, language adapters для JavaScript/TypeScript, Python, Java и Go, нормализация, токенизация, Tree-sitter, algorithms и ограниченный worker pool по числу CPU.
- **База:** PostgreSQL — источник истины для пользователей, заданий, загрузок, запусков и результатов.
- **Redis:** BullMQ, rate limiting, короткоживущий кеш и публикация progress-событий.
- **Очереди:** BullMQ на стороне NestJS.
- **Файлы:** MinIO локально; через S3-compatible adapter можно переключиться на Amazon S3.
- **Realtime:** SSE для статусов и прогресса; после переподключения frontend получает актуальный snapshot. Polling используется как fallback.
- **Инфраструктура:** Docker Compose и отдельные multi-stage Dockerfile для frontend, NestJS и Go.
- **Frontend skills:** обязательное применение `web-design-guidelines` и `vercel-react-best-practices` из `vercel-labs/agent-skills` при разработке и итоговом review; `anthropics/frontend-design` не используется.

Основной репозиторий — `https://github.com/kravchenkoegorii/antiplagitarism`. `README.md` и GitHub description пишутся на английском; в корне должны быть `LICENSE`, `.gitignore`, `.gitattributes`, `.editorconfig`, `.env.example` и инструкции запуска. На момент scaffold выбираются актуальные совместимые stable/LTS-версии технологий, проверяются по официальным release notes и фиксируются lock-файлами, Go modules и container tags/digests.

### Важное решение по BullMQ, gRPC и Go

BullMQ является TypeScript/Node.js-очередью, поэтому Go-сервис не читает её внутренние структуры напрямую. Отдельный NestJS `analysis-orchestrator` работает как BullMQ Worker, берёт job и вызывает один из Go analysis workers **только по gRPC**. HTTP между orchestrator и analyzers не используется.

Контракты находятся в версионируемой директории `proto/analysis/v1`. Из `.proto` генерируются TypeScript-клиент для NestJS и Go-серверные интерфейсы. Основной RPC имеет вид `RunAnalysis(AnalysisRequest) returns (stream AnalysisEvent)`: Go-сервис отправляет стадии, проценты, промежуточные результаты и финальное событие в server stream. Отдельные unary RPC используются для `CancelAnalysis` и health check.

В protobuf передаются ID запуска, выбранный алгоритм, параметры и ключи объектов в MinIO/S3. Архивы и исходники не пересылаются внутри gRPC-сообщений: Go worker скачивает их из object storage. Для каждого вызова задаются deadline, cancellation и request ID. Go-сервис остаётся stateless; NestJS сохраняет события в PostgreSQL/Redis и транслирует их frontend через SSE.

### Модель Go workers

В MVP используется **один универсальный образ `analyzer-go` и несколько одинаковых реплик**, а не отдельный сервис для каждого алгоритма. Каждый analyzer содержит registry реализаций (`text-ngram`, `winnowing`, `gst`, `ast-subtree`, `tree-edit-distance`) и по gRPC-запросу запускает нужную. Реплики горизонтально масштабируются и могут одновременно обрабатывать как разные архивы, так и части одного большого запуска.

Алгоритмы отделены от языка через `LanguageAdapter`: он задаёт extensions, фильтры, tokenizer, normalization, parser, правила обхода AST и отображение узлов обратно в строки. Отдельный сервис на каждый язык не создаётся. Конфигурация и thresholds могут иметь language-specific defaults, потому что распределения scores у разных языков отличаются.

Работа делится не на job для каждой отдельной пары файлов, а на разумные единицы:

1. `INGEST_ARCHIVE` — один раз читает исходный архив и создаёт source bundles отдельных submissions.
2. `PREPROCESS_SUBMISSION` — один раз строит нормализованный текст, токены, fingerprints и AST для одной работы.
3. `BUILD_CANDIDATES` — дешёвым индексом отбирает пары, требующие полного сравнения.
4. `COMPARE_BATCH` — один алгоритм сравнивает пачку, например 100–500 candidate pairs.
5. `AGGREGATE_RESULTS` — объединяет scores, строит группы и итоговый отчёт.

Результаты preprocessing сохраняются как версионированные compressed artifacts в MinIO/S3, а в PostgreSQL лежат metadata и checksum. Поэтому каждый алгоритм не скачивает и не разбирает исходный ZIP заново. Analyzer использует локальный ограниченный LRU-кеш artifacts; Redis хранит только небольшие краткоживущие данные и не используется как хранилище больших AST.

Если профилирование покажет, что AST/graph-задачи вытесняют быстрые алгоритмы, позже вводятся очереди `light` и `heavy` и разные лимиты CPU/RAM. При этом используется тот же Go binary с разной конфигурацией capabilities, без дублирования отдельных кодовых баз под каждый алгоритм.

## 5. Возобновляемая загрузка

Используется S3 Multipart Upload:

1. Frontend запрашивает у NestJS upload session.
2. NestJS создаёт multipart upload и выдаёт presigned URL для частей.
3. Браузер режет файл на части, например по 8–16 MiB, и загружает несколько частей параллельно напрямую в MinIO/S3.
4. Процент и скорость считаются по реально отправленным байтам; отображаются текущая скорость, загруженный объём, ETA и общий процент.
5. `uploadId`, номера частей и ETag сохраняются локально и на сервере.
6. При обрыве применяется retry с exponential backoff. После восстановления проверяется список загруженных частей и передаются только отсутствующие.
7. Если presigned URL истёк, frontend запрашивает новый, не начиная загрузку сначала.
8. После `CompleteMultipartUpload` backend проверяет размер/checksum, создаёт submission и ставит анализ в очередь.

Статусы загрузки: `CREATED`, `UPLOADING`, `PAUSED`, `VERIFYING`, `UPLOADED`, `FAILED`, `CANCELED`.

## 6. Импорт архива и фильтрация исходного кода

После загрузки архив не распаковывается целиком в постоянное хранилище. Отдельный ingestion job потоково читает его содержимое, проверяет лимиты и создаёт **чистый source bundle**, содержащий только файлы, нужные для анализа.

### Что исключается по умолчанию

- зависимости: `node_modules`, `vendor`, `third_party`, `site-packages`, `.venv`, `venv`;
- VCS и IDE: `.git`, `.svn`, `.idea`, `.vscode`;
- результаты сборки: `dist`, `build`, `out`, `.next`, `.nuxt`, `target`, `bin`, `obj`, `coverage`, `cmake-build-*`;
- кеши: `.cache`, `.turbo`, `.gradle`, `__pycache__`, `.pytest_cache`, `.mypy_cache`;
- бинарные файлы, изображения, видео, архивы внутри архива, source maps и minified/generated code;
- lock-файлы и метаданные зависимостей не участвуют в сравнении, но часть из них может сохраняться как описание проекта.

Фильтры задаются gitignore-подобными glob-правилами. Есть системный набор, настройки конкретного языка и пользовательские include/exclude overrides для задания. Перед запуском преподаватель видит preview и может вернуть ошибочно исключённый файл.

### Allowlist исходников

- JavaScript/TypeScript: `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`;
- Python: `.py`;
- Java: `.java`;
- C#: `.cs`;
- Go: `.go`;
- C/C++: `.c`, `.h`, `.cc`, `.cpp`, `.cxx`, `.hpp`.

В основной версии реально анализируются JavaScript/TypeScript, Python, Java и Go. C#, C, C++ и другие типы могут классифицироваться фильтром, но полноценный анализ для них пока является расширением. Алгоритмы реализуются один раз над общими text/token/AST representations, а language adapters только строят эти представления. Расширение не считается кодом только по имени: проверяются лимит размера, бинарные сигнатуры/нулевые байты, кодировка и возможность разбора parser выбранного для задания языка. Файлы другого языка не сравниваются с submissions текущего задания и показываются в preview как исключённые или требующие внимания.

### Общий и шаблонный код

Преподаватель может отдельно загрузить starter template. Его fingerprints исключаются из similarity score. Дополнительно система помечает фрагменты, встречающиеся, например, более чем в 80% работ, как вероятный boilerplate. Автоматическое исключение таких фрагментов настраивается и отображается в отчёте, чтобы массовое копирование не было скрыто случайно.

### Безопасность и экономия места

- защита от Zip Slip: нормализация пути и запрет выхода за временный каталог;
- настраиваемые лимиты на размер архива, суммарный распакованный размер, число файлов, глубину каталогов, размер одного файла и compression ratio;
- вложенные архивы в MVP не распаковываются автоматически;
- временный каталог удаляется после формирования source bundle;
- исходный архив хранится в отдельном `raw-uploads` bucket ограниченное время, например 7 дней, после чего удаляется lifecycle policy; source bundle и его checksum сохраняются;
- для аудита можно включить опцию долгосрочного хранения оригинала на уровне задания.

Интерфейс показывает: исходный размер, размер чистого bundle, число просмотренных/принятых/исключённых файлов, сэкономленное место и список исключений с причинами (`DEPENDENCY`, `BUILD_OUTPUT`, `BINARY`, `TOO_LARGE`, `UNSUPPORTED_LANGUAGE`, `GENERATED`, `USER_RULE`).

## 7. Jobs и прогресс анализа

У одного `AnalysisRun` есть pipeline:

`QUEUED → INGESTING → FILTERING → PARSING → FINGERPRINTING → CANDIDATE_SEARCH → COMPARING → AGGREGATING → COMPLETED`.

Дополнительные конечные состояния: `PARTIALLY_COMPLETED`, `FAILED`, `CANCELED`.

Для каждого этапа, алгоритма и batch создаётся `AlgorithmJob` со статусами; отдельная запись на каждую пару не создаётся, чтобы не раздувать очередь:

`QUEUED`, `RUNNING`, `RETRYING`, `SUCCEEDED`, `FAILED`, `SKIPPED`, `CANCELED`.

Храним и показываем:

- алгоритм и текущий файл/пару;
- `progressPercent`;
- обработано файлов/пар и общее количество;
- `queuedAt`, `startedAt`, `finishedAt`, `durationMs`;
- номер попытки и причину ошибки;
- worker ID и версию алгоритма;
- промежуточные и итоговые scores.

Пример интерфейса: «Winnowing: 100%, 12.4 s», «AST subtree: 63%, 47/75 пар», «Tree Edit Distance: ожидает». Ошибка одного алгоритма не обязательно останавливает весь запуск: результат может стать `PARTIALLY_COMPLETED`.

## 8. Модель данных верхнего уровня

`User`, `Course`, `Assignment`, `Submission`, `SourceFile`, `UploadSession`, `IngestionManifest`, `ExcludedFile`, `AnalysisRun`, `AlgorithmJob`, `ComparisonResult`, `MatchedFragment`, `Report`.

У каждой сущности есть владелец/tenant. Объекты в MinIO/S3 хранятся под ключами с ID преподавателя и задания. Исходники разных преподавателей недоступны друг другу.

## 9. Docker и локальный запуск

`compose.yaml` поднимает:

- `frontend`;
- `api`;
- `analysis-orchestrator`;
- один или несколько `analyzer-go`;
- `postgres`;
- `redis`;
- `minio` и `minio-init` для создания bucket;
- опционально reverse proxy.

Требования к сборке:

- multi-stage Dockerfile и минимальные runtime images;
- lock-файлы копируются до исходников, чтобы слой зависимостей кешировался;
- BuildKit cache mounts для pnpm, Go modules и Go build cache;
- `.dockerignore` для каждого build context;
- английский `README.md`, `LICENSE`, корректные `.gitignore` и repository description;
- ESLint/Prettier/typecheck для frontend, NestJS API и orchestrator с нулём допустимых warnings в CI;
- healthchecks, named volumes, migrations и `.env.example`;
- development override с hot reload;
- запуск одной командой: `docker compose up --build`.

## 10. Границы первой версии

В MVP входят регистрация, курсы/задания, выбор одного языка задания, resumable upload, безопасный streaming-import и source filtering, language adapters и parsers для JavaScript/TypeScript, Python, Java и Go, все восемь основных методов сравнения — Exact Hash, character n-gram, token n-gram, Winnowing, Greedy String Tiling, LCS, AST Subtree/Vector Similarity и Tree Edit Distance — фоновые jobs, realtime-прогресс, матрица сходства, side-by-side diff и PDF/HTML/CSV export.

Выполнение загруженного кода не требуется: система только разбирает текст и AST. Нужно защититься от ZIP Slip, zip bombs, чрезмерного размера архивов и неподдерживаемых типов файлов.

Поверх обязательной восьмёрки добавляются ограниченный Levenshtein baseline, Hybrid Score, дополнительная стратегия candidate generation, автоматическая генерация маскированного датасета, расширенные исследовательские секции отчётов и при необходимости adapters для C#, C, C++, Kotlin и других языков. Из алгоритмических направлений исключены CFG/PDG; межъязыковое сравнение также остаётся вне scope.
