# AntiClone

[Українською](README.ua.md)

AntiClone helps instructors review structural similarity in student source code. It shows
similarity scores and matched code side by side so you can examine the evidence and record a
review decision.

## Run locally

1. Install and open Docker Desktop. You will also need a web browser and an internet connection
   for the first build. [Docker Desktop installation guide](https://docs.docker.com/desktop/)
2. On GitHub, select **Code → Download ZIP** and extract the archive. If you received the project
   as a ZIP file, extract that file.
3. Open a terminal in the extracted folder that contains `compose.yaml`. On Windows, type
   `powershell` in the File Explorer address bar and press Enter. On macOS, open Terminal, type
   `cd` followed by a space, drag the folder into Terminal, and press Enter. On Linux, use your file
   manager's **Open in Terminal** option or navigate to the folder with `cd`.
4. Run these commands in that terminal.

   ```bash
   docker compose version
   docker compose up --build --wait
   ```

   Compose sets up storage, applies database migrations, and creates the demo account on first
   launch. The first build can take several minutes.

5. Open [http://localhost:5173](http://localhost:5173) and select **Sign in** with the demo
   credentials below.

### Demo sign-in

| Field    | Value             |
| -------- | ----------------- |
| Email    | `admin@gmail.com` |
| Password | `admin`           |

If the email already exists in your local database, use that account's existing password.

## Try the sample assignment

1. Select **New course**, give it a name, and open it.
2. Select **New assignment**, enter a name, and choose **TypeScript**.
3. Select **Upload ZIP** and choose the [sample submissions ZIP](examples/typescript-submissions.zip)
   from the project’s `examples` folder. Select **Start upload**, then **Scan archive**.
4. Review the preview, select **Confirm … files**, then select **Done**.
5. Select **Analyze**, then **Start analysis**. When the run completes, select **View full results**
   and open a pair to inspect the scores and matched code. To revisit a run later, open the
   assignment and select **View analysis**.

For your own submissions, put one folder per student at the top level of the ZIP. Each assignment
uses one language. AntiClone supports JavaScript, TypeScript (including TSX), Python, Java, and Go.

### ZIP upload limits

A ZIP can be up to 4 GiB, expand to 16 GiB, and contain up to 50,000 entries. Paths can have
up to 32 components including the filename. AntiClone compares source files up to 4 MiB each
and allows a compression ratio of up to 200:1 for files it scans. Dependency and build folders
such as `node_modules`, `.gradle`, `build`, and `target` count toward the archive limits and
are excluded from comparison. Each student's internal source bundle has a 96 MiB limit.
After you confirm the preview, AntiClone saves the selected source files and removes the original
ZIP from storage. Scanning and confirmation temporarily need disk space for a working copy of the ZIP.

## Optional configuration

The local setup works with the built-in defaults. To change a setting, copy
[`.env.example`](.env.example) to a file named `.env` in the same folder as `compose.yaml`.
For example, `UPLOAD_MAX_ARCHIVE_BYTES` sets the ZIP upload size limit in bytes.
Run `docker compose up --wait` after editing `.env` to apply your changes.

## Stop and reopen

Run `docker compose stop` from the project folder when you are done. This keeps your courses,
uploads, and analysis results. To reopen the app, start Docker Desktop, run
`docker compose up --wait` from the same folder, and return to [http://localhost:5173](http://localhost:5173).

## Troubleshooting

- If the Docker command cannot connect, open Docker Desktop and wait for it to finish starting.
- If Compose cannot find its configuration, check that the terminal is in the folder containing
  `compose.yaml`.
- If Docker reports that a port is already in use, stop the application or container using the
  reported port and retry.
- If a service fails to start, run `docker compose ps -a` and `docker compose logs --tail=50` from
  the project folder to see what failed.
