import Editor, { type OnMount } from '@monaco-editor/react';
import { useQuery } from '@tanstack/react-query';
import type * as Monaco from 'monaco-editor';
import { type KeyboardEvent, useMemo, useState } from 'react';

import { api, type ComparisonResult } from './api.js';

interface SourceSide {
  studentName: string;
  files: { path: string; content: string }[];
}

interface ComparisonSource {
  left: SourceSide;
  right: SourceSide;
}

const representations = ['original', 'normalized', 'tokens', 'ast'] as const;
type Representation = (typeof representations)[number];

export function ComparisonWorkspace({
  result,
  activeFragment,
}: {
  result: ComparisonResult;
  activeFragment?: ComparisonResult['fragments'][number];
}) {
  const source = useQuery({
    queryKey: ['comparison-source', result.id],
    queryFn: () => api<ComparisonSource>(`/comparison-results/${result.id}/source`),
  });
  const [representation, setRepresentation] = useState<Representation>('original');
  const [leftPath, setLeftPath] = useState('');
  const [rightPath, setRightPath] = useState('');
  const leftPathValue =
    leftPath !== ''
      ? leftPath
      : (activeFragment?.leftFilePath ?? source.data?.left.files[0]?.path ?? '');
  const rightPathValue =
    rightPath !== ''
      ? rightPath
      : (activeFragment?.rightFilePath ?? source.data?.right.files[0]?.path ?? '');
  const left = source.data?.left.files.find((file) => file.path === leftPathValue);
  const right = source.data?.right.files.find((file) => file.path === rightPathValue);
  const leftValue = useMemo(
    () => present(left?.content ?? '', representation),
    [left?.content, representation],
  );
  const rightValue = useMemo(
    () => present(right?.content ?? '', representation),
    [right?.content, representation],
  );

  const mounted: {
    left?: Monaco.editor.IStandaloneCodeEditor;
    right?: Monaco.editor.IStandaloneCodeEditor;
    syncing: boolean;
  } = { syncing: false };
  const connect =
    (side: 'left' | 'right'): OnMount =>
    (editor) => {
      mounted[side] = editor;
      editor.onDidScrollChange((event) => {
        if (mounted.syncing || !event.scrollTopChanged) return;
        const peer = side === 'left' ? mounted.right : mounted.left;
        if (peer === undefined) return;
        mounted.syncing = true;
        peer.setScrollTop(editor.getScrollTop());
        mounted.syncing = false;
      });
    };

  if (source.isPending) return <p className="result-empty">Loading source files…</p>;
  if (source.isError)
    return <p className="error">Source files could not be loaded: {source.error.message}</p>;
  if (left === undefined || right === undefined)
    return <p className="result-empty">No source files are available.</p>;

  return (
    <section className="comparison-workspace" aria-label="Source comparison workspace">
      <div
        aria-label="Code representation"
        className="representation-tabs"
        onKeyDown={cycleTabs}
        role="tablist"
      >
        {representations.map((item) => (
          <button
            aria-selected={representation === item}
            className={representation === item ? 'active' : ''}
            key={item}
            onClick={() => setRepresentation(item)}
            role="tab"
            type="button"
          >
            {item === 'ast' ? 'AST' : item.charAt(0).toUpperCase() + item.slice(1)}
          </button>
        ))}
      </div>
      <div className="code-panels">
        <CodePanel
          files={source.data.left.files}
          label={source.data.left.studentName}
          onMount={connect('left')}
          path={leftPathValue}
          setPath={setLeftPath}
          value={leftValue}
          {...(activeFragment === undefined ? {} : { targetLine: activeFragment.leftStartLine })}
        />
        <CodePanel
          files={source.data.right.files}
          label={source.data.right.studentName}
          onMount={connect('right')}
          path={rightPathValue}
          setPath={setRightPath}
          value={rightValue}
          {...(activeFragment === undefined ? {} : { targetLine: activeFragment.rightStartLine })}
        />
      </div>
      <p className="comparison-hint">
        Panels scroll together. Select an evidence fragment above to inspect its file and line
        coordinates.
      </p>
    </section>
  );
}

function CodePanel({
  files,
  label,
  path,
  setPath,
  value,
  onMount,
  targetLine,
}: {
  files: SourceSide['files'];
  label: string;
  path: string;
  setPath: (path: string) => void;
  value: string;
  onMount: OnMount;
  targetLine?: number;
}) {
  return (
    <div className="code-panel">
      <label>
        <span>{label}</span>
        <select value={path} onChange={(event) => setPath(event.target.value)}>
          {files.map((file) => (
            <option key={file.path} value={file.path}>
              {file.path}
            </option>
          ))}
        </select>
      </label>
      <Editor
        height="380px"
        language={languageFor(path)}
        onMount={(editor, monaco) => {
          onMount(editor, monaco);
          if (targetLine !== undefined) editor.revealLineInCenter(targetLine);
        }}
        options={{
          readOnly: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          wordWrap: 'on',
        }}
        value={value}
      />
    </div>
  );
}

function present(source: string, representation: Representation): string {
  if (representation === 'original') return source;
  if (representation === 'normalized')
    return source
      .replaceAll(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
      .replaceAll(/\s+/g, ' ')
      .trim();
  if (representation === 'tokens')
    return source.match(/[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|\S/g)?.join(' ') ?? '';
  return 'AST is computed by the language adapter during analysis and is available as an algorithm feature.\n\nUse Tokens or Normalized source to inspect this fragment.';
}

function languageFor(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase();
  return extension === 'ts' || extension === 'tsx'
    ? 'typescript'
    : extension === 'py'
      ? 'python'
      : extension === 'java'
        ? 'java'
        : extension === 'go'
          ? 'go'
          : 'javascript';
}

function cycleTabs(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const current = tabs.indexOf(event.target as HTMLButtonElement);
  if (current < 0 || tabs.length === 0) return;
  event.preventDefault();
  const direction = event.key === 'ArrowRight' ? 1 : -1;
  tabs[(current + direction + tabs.length) % tabs.length]?.focus();
}
