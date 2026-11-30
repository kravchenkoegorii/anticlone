# UI/UX-план системы антиплагиата

## 1. Направление дизайна

Интерфейс должен ощущаться как **forensic workspace для анализа кода**, а не как шаблонная SaaS-админка. Основной визуальный материал — код, совпавшие фрагменты, связи между работами и ход вычислений. Дизайн desktop-first, информационно плотный, но с ясной иерархией.

Язык продуктового интерфейса — **английский**. На английском пишутся navigation labels, формы, кнопки, статусы, validation/error messages, empty/loading states, tooltips, пояснения алгоритмов и подписи PDF/HTML/CSV. Пользовательский контент — имена, названия курсов и заданий — не переводится. Локализация UI на украинский или русский в MVP не входит; украинский остаётся языком будущего текста магистерской работы.

Визуальный характер:

- спокойные нейтральные поверхности вместо повсеместных карточек;
- один основной холодный accent и отдельная шкала риска от нейтрального через amber к red;
- `Instrument Sans` или `IBM Plex Sans` для интерфейса, `JetBrains Mono` для кода и технических значений;
- светлая и тёмная темы, но code comparison остаётся контрастным в обеих;
- тонкие разделители, вложенные поверхности и цветовые полосы состояния вместо чрезмерных теней;
- анимация только для progress, появления событий, раскрытия деталей и перехода между matrix/compare;
- никакой декоративной purple-gradient эстетики, огромных пустых hero-блоков и одинаковых rounded cards.

## 2. Информационная архитектура

Основная навигация:

1. **Overview** — активные проверки, недавние задания, требующие внимания ошибки.
2. **Courses** — курсы и группы.
3. **Assignments** — лабораторные и наборы submissions.
4. **Runs** — история всех запусков анализа.
5. **Reports** — завершённые отчёты и экспорт.
6. **Settings** — профиль, хранение, алгоритмы и правила исключения.

В sidebar также показывается компактный глобальный индикатор активных jobs. Клик открывает очередь независимо от текущей страницы.

## 3. Основные экраны

### 3.1. Авторизация

Простые экраны `Register` и `Login`: имя/никнейм, email, пароль. Без маркетингового лендинга внутри формы. Ясные ошибки, password visibility, Caps Lock warning и состояние отправки.

### 3.2. Overview

- активные analysis runs с текущей стадией и ETA;
- недавние курсы/задания;
- проверки с `FAILED` или `PARTIALLY_COMPLETED`;
- краткие показатели: завершено за неделю, средняя длительность, submissions processed;
- кнопка `New assignment` как главное действие.

### 3.3. Assignment workspace

Страница одного задания содержит вкладки:

- `Submissions` — список студентов, файлы, язык, ingest status;
- `Upload` — новая групповая загрузка;
- `Runs` — запуски с разными наборами алгоритмов;
- `Results` — последняя матрица и подозрительные пары;
- `Configuration` — threshold, normalization, algorithms, template code и exclusions.

У задания есть один выбранный язык: JavaScript/TypeScript, Python, Java или Go. Он применяется ко всем submissions задания и после первого подтверждённого ingest не меняется без создания нового запуска/задания. C#, C и C++ пока не показываются как доступные structured profiles. Cross-language comparison в интерфейсе не предлагается.

### 3.4. Upload center

Во время multipart upload показываются:

- имя и размер архива;
- общий процент;
- отправленные/общие байты;
- текущая и средняя скорость;
- ETA;
- число частей: completed/uploading/retrying;
- состояния `Uploading`, `Paused`, `Reconnecting`, `Verifying`, `Completed`, `Failed`;
- действия `Pause`, `Resume`, `Cancel`, `Retry failed parts`.

После загрузки экран переходит в ingest preview:

- сколько файлов найдено, принято и исключено;
- размер исходного архива и source bundle;
- сколько места сэкономлено;
- дерево файлов с include/exclude toggle;
- фильтры по языку и причине исключения;
- предупреждения о zip bomb, слишком больших или повреждённых файлах.
- предупреждения о файлах, не соответствующих выбранному языку задания; они исключаются из анализа и не сравниваются с другим языком.

### 3.5. Analysis run

Верхняя часть страницы:

- название задания и run ID;
- общий статус, процент, время начала и elapsed time;
- stage timeline: `Ingest → Parse → Fingerprint → Candidates → Compare → Aggregate`;
- кнопки `Cancel`, `Retry failed`, `Duplicate configuration`.

Центральная часть — плотная таблица jobs:

- algorithm;
- scope: submission/pair batch;
- worker ID;
- status;
- progress;
- processed/total;
- queued/start/duration;
- retries;
- раскрываемая ошибка.

Фильтры: stage, algorithm, status, worker, duration. Строка job раскрывает timeline событий и технические параметры алгоритма. Завершённые строки не исчезают и не пересортировываются неожиданно.

Пример строки:

`AST Subtree · batch 04 · RUNNING · 318/500 · 63% · worker-2 · 00:47`

Нижняя панель `Live events` показывает важные события без потока шумных debug-логов. При обрыве SSE появляется ненавязчивый banner `Live updates disconnected — reconnecting`; после восстановления загружается актуальный snapshot.

### 3.6. Results overview

Три взаимосвязанных режима:

1. **Pairs:** сортируемый список подозрительных пар с overall score, отдельными algorithm scores и числом matched fragments.
2. **Matrix:** heatmap всех submissions; клик по ячейке открывает сравнение пары.
3. **Groups:** граф/список кластеров потенциально связанных работ.

Фильтры: общий threshold, алгоритм, студент, группа, минимальная длина совпадения, учитывать/не учитывать template code. Изменение фильтра обновляет все три режима одинаково.

### 3.7. Comparison workspace — главный экран продукта

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Иван ↔ Мария   Overall 87%   Winnowing 91%   GST 84%   AST 82%     │
├───────────────┬────────────────────────────┬─────────────────────────┤
│ Matches       │ student-a/src/main.ts      │ student-b/app/index.ts  │
│ 01  lines...  │                            │                         │
│ 02  lines...  │   synchronized code diff with highlighted ranges    │
│ 03  lines...  │                            │                         │
│               │                            │                         │
├───────────────┴────────────────────────────┴─────────────────────────┤
│ Evidence: normalization · parameters · common-template exclusions   │
└──────────────────────────────────────────────────────────────────────┘
```

Возможности:

- два Monaco editors с synchronized scroll;
- подсветка соответствующих фрагментов одним цветом в обеих панелях;
- minimap с расположением всех совпадений;
- переход между matches клавишами;
- переключение `Original / Normalized / Tokens / AST`;
- вкладки алгоритмов и разложение Hybrid Score;
- показ причины: какие fingerprints/tiles/subtrees совпали;
- исключение конкретного boilerplate-фрагмента с пересчётом результата;
- комментарий преподавателя и метка `Reviewed`, `Expected similarity`, `Needs investigation`;
- постоянная ссылка на выбранную пару, файл, алгоритм и match.

## 4. Визуальный язык состояний

Статусы кодируются не только цветом, но и формой/иконкой/текстом:

- queued — нейтральная точка;
- running — активная полоса progress;
- retrying — amber с номером попытки;
- succeeded — check;
- partially completed — split-circle/amber;
- failed — red с доступной причиной;
- canceled — muted stop.

Similarity color scale едина во всех экранах. Цвет не означает доказанный плагиат: подписи используют `low similarity`, `review suggested`, `high similarity`, а не `guilty`.

## 5. Компоненты и frontend-библиотеки

- React + Vite + TypeScript;
- ESLint flat config + Prettier с отдельными `lint`, `format:check` и `typecheck` gates;
- React Router;
- TanStack Query для server state;
- TanStack Table для jobs и submissions;
- Tailwind CSS + Radix primitives, но со своим design system вместо стандартной темы;
- Monaco Editor для кода и diff;
- Recharts для временных графиков и распределений;
- Cytoscape.js или Sigma.js для больших similarity graphs;
- React Resizable Panels для comparison workspace;
- Motion только для коротких функциональных переходов;
- Lucide icons;
- Zustand только для локального состояния сложного comparison workspace, если обычного React state недостаточно.

## 6. UX-правила

- Все системные строки и export labels используют единый английский glossary; смешанные локали в одном сценарии не допускаются.
- Любой процент сходства должен раскрываться до конкретных доказательств в коде.
- Matrix cell, pair row, graph edge и match должны вести в один и тот же comparison workspace.
- Настройки алгоритмов показываются с безопасными defaults и пояснением влияния параметра.
- Language-specific defaults показываются для выбранного языка задания; пользователь не смешивает языки внутри одного run.
- Долгие операции не блокируют интерфейс; страницу можно закрыть и вернуться позже.
- Состояния хранятся на сервере, а не только в браузере.
- Ошибка одного алгоритма не скрывает успешные результаты остальных.
- Большие списки используют virtualization.
- Все важные действия доступны с клавиатуры; различие состояний не строится только на цвете.
- Для опасных действий есть точное описание последствия; удаление не маскируется общей кнопкой `Reset`.
- На каждом экране есть полезные empty, loading, reconnecting, partial и error states.

## 7. Порядок реализации интерфейса

1. Design tokens, typography, app shell и routing.
2. Assignment workspace и submissions table.
3. Multipart upload + ingest preview.
4. Analysis run + live jobs.
5. Pair results и heatmap.
6. Comparison workspace с Monaco.
7. PDF/HTML/CSV export текущих результатов и фильтров.
8. Groups visualization.
9. Responsive states, keyboard navigation, accessibility и polish.

Главный критерий качества frontend: преподаватель за два клика переходит от общего подозрительного score к конкретным совпавшим строкам и понимает, какой алгоритм и почему сформировал результат.

## 8. Обязательные skills при реализации frontend

Перед началом frontend-разработки устанавливаются и применяются два skills из `vercel-labs/agent-skills`:

1. **`web-design-guidelines`** — для проверки UX, доступности, форм, навигации, состояний интерфейса и визуальной согласованности.
2. **`vercel-react-best-practices`** — для структуры React-кода, data fetching, предотвращения лишних render, оптимизации bundle и производительности.

Команды установки:

```bash
npx skills add https://github.com/vercel-labs/agent-skills --skill web-design-guidelines
npx skills add https://github.com/vercel-labs/agent-skills --skill vercel-react-best-practices
```

Оба навыка используются при реализации и финальном frontend review. `frontend-design` из `anthropics/skills` в проекте не используется и в список зависимостей/инструкций не входит.
