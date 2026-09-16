const supportedLanguages = ['JavaScript', 'TypeScript', 'Python', 'Java', 'Go'] as const;

export function App() {
  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Source-code similarity workspace</p>
          <h1>Antiplagitarism</h1>
        </div>
        <span className="status">Implementation started</span>
      </header>

      <section className="hero" aria-labelledby="start-title">
        <div>
          <p className="step">New analysis</p>
          <h2 id="start-title">Upload one assignment batch</h2>
          <p className="description">
            One ZIP contains one folder per student. Every submission in the batch uses the same
            programming language.
          </p>
        </div>

        <form className="analysis-form">
          <label htmlFor="language">Programming language</label>
          <select id="language" name="language" defaultValue="auto">
            <option value="auto">Detect automatically</option>
            {supportedLanguages.map((language) => (
              <option key={language} value={language.toLowerCase()}>
                {language}
              </option>
            ))}
          </select>
          <p className="hint">
            The detected language will be shown for confirmation before analysis.
          </p>

          <label className="dropzone" htmlFor="archive">
            <strong>Select a ZIP archive</strong>
            <span>Upload wiring is added in the next vertical slice.</span>
          </label>
          <input id="archive" name="archive" type="file" accept=".zip,application/zip" />
          <button type="button" disabled>
            Continue to ingest preview
          </button>
        </form>
      </section>
    </main>
  );
}
