import Editor, { type OnMount } from '@monaco-editor/react';
import { useQuery } from '@tanstack/react-query';
import type * as Monaco from 'monaco-editor';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';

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

interface MountedEditor {
  editor: Monaco.editor.IStandaloneCodeEditor;
  decorations: Monaco.editor.IEditorDecorationsCollection;
}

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
  const [editorsVersion, setEditorsVersion] = useState(0);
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

  const mounted = useRef<{ left?: MountedEditor; right?: MountedEditor; syncing: boolean }>({
    syncing: false,
  });
  useEffect(() => {
    const ranges: Record<'left' | 'right', readonly [number, number] | undefined> = {
      left:
        representation === 'original' && activeFragment?.leftFilePath === leftPathValue
          ? [activeFragment.leftStartLine, activeFragment.leftEndLine]
          : undefined,
      right:
        representation === 'original' && activeFragment?.rightFilePath === rightPathValue
          ? [activeFragment.rightStartLine, activeFragment.rightEndLine]
          : undefined,
    };
    for (const side of ['left', 'right'] as const) {
      const state = mounted.current[side];
      const range = ranges[side];
      if (state === undefined) continue;
      state.decorations.set(
        range === undefined
          ? []
          : [
              {
                range: {
                  startLineNumber: range[0],
                  startColumn: 1,
                  endLineNumber: range[1],
                  endColumn: 1,
                },
                options: {
                  isWholeLine: true,
                  className: 'similarity-match-line',
                  linesDecorationsClassName: 'similarity-match-gutter',
                },
              },
            ],
      );
      if (range !== undefined) state.editor.revealLinesInCenter(range[0], range[1]);
    }
  }, [activeFragment, editorsVersion, leftPathValue, representation, rightPathValue]);
  const connect =
    (side: 'left' | 'right'): OnMount =>
    (editor) => {
      // The callback runs after Monaco mounts; this ref is intentionally transient editor state.
      // eslint-disable-next-line react-hooks/refs
      mounted.current[side] = { editor, decorations: editor.createDecorationsCollection() };
      setEditorsVersion((version) => version + 1);
      editor.onDidScrollChange((event) => {
        if (mounted.current.syncing || !event.scrollTopChanged) return;
        const peer = side === 'left' ? mounted.current.right : mounted.current.left;
        if (peer === undefined) return;
        mounted.current.syncing = true;
        peer.editor.setScrollTop(editor.getScrollTop());
        mounted.current.syncing = false;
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
        {activeFragment === undefined
          ? 'Panels scroll together. Select an evidence fragment above to inspect it.'
          : `Highlighted lines are evidence from ${activeFragment.algorithm.replaceAll('_', ' ')}. Switch to Original for exact source-line highlighting.`}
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
