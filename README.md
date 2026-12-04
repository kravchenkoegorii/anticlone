# AntiClone

AntiClone is a web application for finding and explaining structural similarity in student
source code. Instructors use similarity scores and matched code fragments to review submissions
and record their own decisions.

## Run AntiClone on your computer

### 1. Install and open Docker Desktop

Follow the installation instructions for your operating system, then open Docker Desktop and
wait for it to finish starting. Docker Desktop includes Docker Compose, which builds and starts
all the project services. You will also need a browser and an internet connection for the first
build. [Docker Desktop installation guide](https://docs.docker.com/desktop/)

### 2. Download and open the project folder

On the GitHub project page, select **Code → Download ZIP** and extract the archive. If you received
the project as a ZIP file, extract that file and open the extracted folder.

Open a terminal in the folder containing `compose.yaml`. On Windows, open the folder in File
Explorer, type `powershell` in the address bar, and press Enter. On macOS, open Terminal, type
`cd` followed by a space, drag the project folder into Terminal, and press Enter. On Linux, use
your file manager's **Open in Terminal** option or navigate to the folder with `cd`.

### 3. Start the application

Run the same commands in PowerShell or Terminal:

```bash
docker compose version
docker compose up --build --wait
```

The first command should print a version number. The second downloads dependencies, builds the
application, and starts the services in the background. The first build can take several minutes.
After the command finishes successfully, open [http://localhost:5173](http://localhost:5173).

### 4. Try a sample assignment

1. Select **Create an account**. Enter your name, email address, and a password of at least 12
   characters. Use the same credentials to sign in on this computer the next time you open AntiClone.
2. Select **New course**, give it a name, and open it. Select **New assignment**, enter a name,
   and choose **TypeScript** for the sample.
3. Select **Upload ZIP** and choose the [sample submissions ZIP](ПРАКТИКА%202026/antiplagiarism-realistic-typescript-10-students.zip)
   included in the `ПРАКТИКА 2026` folder. Select **Start upload**, then **Scan archive**.
   Review the preview, select **Confirm … files**, and then **Done**.
4. Select **Analyze**, then **Start analysis**. Give the progress window a minute to update.
   When **View full results** appears, select it and open a pair to review the similarity scores
   and matched code side by side. You can reopen a saved run from the assignment with
   **View analysis**.

To try your own submissions, prepare a ZIP with one folder per student and use the same
programming language for every submission in the assignment.

### Stop or reopen AntiClone

From the same project folder, run `docker compose stop` when you are done. This keeps the
containers and your work available to reopen. To use AntiClone again, open Docker Desktop and
run `docker compose up --wait`, then return to [http://localhost:5173](http://localhost:5173).

### Troubleshooting startup

- If the terminal cannot connect to Docker, open Docker Desktop and wait for it to start.
- If Compose cannot find a configuration file, check that your terminal is in the folder
  containing `compose.yaml`.
- If Docker reports that a port is already in use, stop the other application or container using
  that port and retry the startup command.
- If a service fails to start, run `docker compose ps -a` and `docker compose logs --tail=50`
  from the project folder. Share the output when asking for help.

## What is implemented

The monorepo contains a working local product stack with:

- a React/Vite frontend;
- a NestJS API;
- a separate NestJS analysis orchestrator;
- a Go analysis service boundary;
- Prisma/PostgreSQL persistence;
- Redis/BullMQ orchestration;
- MinIO object storage;
- versioned protobuf contracts;
- resumable ZIP upload, safe ingest preview and source-bundle storage;
- durable analysis runs, realtime progress, eight explainable methods and candidate search;
- pair/matrix results, synchronized source comparison, review decisions and CSV/HTML/PDF exports.

The analyzer supports JavaScript, TypeScript (including TSX), Python, Java, and
Go. Each assignment uses one language.

## Comparison methods

Standard analysis runs use eight methods: Exact Hash, character n-gram Jaccard, token
n-gram Jaccard, Winnowing, Greedy String Tiling, LCS, AST node n-gram Jaccard,
and edit distance over AST node sequences.
The analysis dialog exposes the LCS, GST and AST sequence edit limits. Set
a limit to `0` to compare the full input. See the [research protocol](docs/research-protocol.md)
for the separate subtree-hash and exact ordered-tree experiments.

## Development prerequisites

- Node.js 24 LTS
- pnpm 12
- Go 1.27
- Docker with Docker Compose

### Developer setup

```bash
cp .env.example .env
pnpm install
pnpm compose:up
```

Open the [local UI](http://localhost:5173). For source-mounted hot reload, use
`pnpm compose:dev`. See [local development](docs/local-development.md) for
health endpoints, Go rebuilds, storage layout, and reset instructions.

## Documentation

- [Project overview](docs/project-overview.md) — end-to-end workflow and code locations
- [Contracts and state](docs/contracts-and-state.md) — REST, gRPC, progress, and storage
- [Operations runbook](docs/runbook.md) — recovery and demo resets
- [Architecture decisions](docs/adr/) and [toolchain versions](docs/technology-versions.md)
- [Research protocol](docs/research-protocol.md) and [master plan](anticlone-master-plan.md)
- [GitLab laboratory study](docs/gitlab-lab-study.md) — coverage, comparison results, and reproducibility
- [Repository instructions for coding agents](AGENTS.md)

## Verification

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
pnpm contracts:check
pnpm audit --prod
pnpm compose:smoke
```

See [known limitations](docs/known-limitations.md) before interpreting scores or preparing an experiment.

## License

MIT
