import { Fragment, useMemo, type ElementType, type ReactNode } from 'react';

/**
 * Small, dependency-free Markdown subset for assistant answers.
 * Supports ATX headings, fenced + inline code, bold/italic/strikethrough,
 * non-navigating links, lists (one nesting level), blockquotes and rules.
 * Tables and task lists are intentionally out of scope.
 *
 * Safety: every node below is a React element or text node. Raw HTML is never
 * parsed or injected, so markup in the source renders as literal text.
 */

type ListItem = { text: string; children: string[] };

const RE_FENCE = /^\s*```(.*)$/;
const RE_FENCE_CLOSE = /^\s*```\s*$/;
const RE_HEADING = /^(#{1,6})\s+(.*)$/;
const RE_HR = /^(?:-{3,}|\*{3,}|_{3,})\s*$/;
const RE_QUOTE = /^\s*>\s?(.*)$/;
const RE_UL = /^(\s*)([-*+])\s+(.*)$/;
const RE_OL = /^(\s*)(\d+)[.)]\s+(.*)$/;
const RE_ESCAPABLE = /[\\`*_{}[\]()#+\-.!~>]/;

function countRun(text: string, start: number, char: string): number {
  let end = start;
  while (end < text.length && text[end] === char) end += 1;
  return end - start;
}

function parseInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let buffer = '';
  let index = 0;
  let keyId = 0;

  const flush = () => {
    if (buffer) {
      nodes.push(buffer);
      buffer = '';
    }
  };
  const push = (node: ReactNode) => {
    flush();
    nodes.push(<Fragment key={`i${keyId++}`}>{node}</Fragment>);
  };

  while (index < text.length) {
    const char = text[index];

    if (char === '\\' && index + 1 < text.length && RE_ESCAPABLE.test(text[index + 1])) {
      buffer += text[index + 1];
      index += 2;
      continue;
    }

    if (char === '`') {
      const run = countRun(text, index, '`');
      const fence = '`'.repeat(run);
      const close = text.indexOf(fence, index + run);
      if (close !== -1) {
        push(<code className="md-inline-code">{text.slice(index + run, close)}</code>);
        index = close + run;
        continue;
      }
      buffer += fence;
      index += run;
      continue;
    }

    if (text.startsWith('**', index) || text.startsWith('__', index)) {
      const delim = text.slice(index, index + 2);
      const close = text.indexOf(delim, index + 2);
      if (close !== -1 && close > index + 2) {
        push(<strong>{parseInline(text.slice(index + 2, close))}</strong>);
        index = close + 2;
        continue;
      }
    }

    if (text.startsWith('~~', index)) {
      const close = text.indexOf('~~', index + 2);
      if (close !== -1 && close > index + 2) {
        push(<del>{parseInline(text.slice(index + 2, close))}</del>);
        index = close + 2;
        continue;
      }
    }

    if (char === '*' || char === '_') {
      const close = text.indexOf(char, index + 1);
      if (close !== -1 && close > index + 1) {
        push(<em>{parseInline(text.slice(index + 1, close))}</em>);
        index = close + 1;
        continue;
      }
    }

    if (char === '[') {
      const labelEnd = text.indexOf('](', index + 1);
      if (labelEnd !== -1) {
        const urlEnd = text.indexOf(')', labelEnd + 2);
        if (urlEnd !== -1) {
          const label = text.slice(index + 1, labelEnd);
          const url = text.slice(labelEnd + 2, urlEnd).trim();
          if (label.trim() && url) {
            // Never an anchor/href: arbitrary schemes can't trigger navigation.
            push(<span className="md-link" title={url}>{parseInline(label)}</span>);
            index = urlEnd + 1;
            continue;
          }
        }
      }
    }

    if (char === '\n') {
      push(<br />);
      index += 1;
      continue;
    }

    buffer += char;
    index += 1;
  }

  flush();
  return nodes;
}

function isBlank(line: string): boolean {
  return line.trim() === '';
}

function isBlockStart(line: string): boolean {
  return (
    RE_FENCE.test(line) ||
    RE_HEADING.test(line) ||
    RE_HR.test(line) ||
    RE_QUOTE.test(line) ||
    RE_UL.test(line) ||
    RE_OL.test(line)
  );
}

function parseBlocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let keyId = 0;
  const nextKey = () => `b${keyId++}`;
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (isBlank(line)) {
      index += 1;
      continue;
    }

    const fence = line.match(RE_FENCE);
    if (fence) {
      const lang = fence[1].trim();
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !RE_FENCE_CLOSE.test(lines[index])) {
        body.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(
        <div className="md-codeblock" key={nextKey()}>
          {lang && <span className="md-code-lang">{lang}</span>}
          <pre className="md-pre">
            <code>{body.join('\n')}</code>
          </pre>
        </div>,
      );
      continue;
    }

    const heading = line.match(RE_HEADING);
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${level}` as ElementType;
      blocks.push(
        <Tag className="md-heading" key={nextKey()}>
          {parseInline(heading[2].trim())}
        </Tag>,
      );
      index += 1;
      continue;
    }

    if (RE_HR.test(line)) {
      blocks.push(<hr className="md-hr" key={nextKey()} />);
      index += 1;
      continue;
    }

    if (RE_QUOTE.test(line)) {
      const quote: string[] = [];
      while (index < lines.length) {
        const match = lines[index].match(RE_QUOTE);
        if (!match) break;
        quote.push(match[1]);
        index += 1;
      }
      blocks.push(
        <blockquote className="md-quote" key={nextKey()}>
          {parseInline(quote.join('\n'))}
        </blockquote>,
      );
      continue;
    }

    const unordered = line.match(RE_UL);
    const ordered = line.match(RE_OL);
    if (unordered || ordered) {
      const isOrdered = Boolean(ordered);
      const base = (ordered ?? unordered)!;
      const baseIndent = base[1].length;
      const start = ordered ? Number.parseInt(ordered[2], 10) : 1;
      const items: ListItem[] = [];

      while (index < lines.length && !isBlank(lines[index])) {
        const current = lines[index];
        const item = current.match(RE_UL) ?? current.match(RE_OL);
        if (item) {
          const indent = item[1].length;
          const itemText = item[3];
          if (indent > baseIndent && items.length > 0) {
            items[items.length - 1].children.push(itemText);
          } else {
            items.push({ text: itemText, children: [] });
          }
          index += 1;
          continue;
        }
        // Indented continuation belongs to the item above it.
        if (items.length > 0 && /^\s+/.test(current)) {
          items[items.length - 1].text += `\n${current.trim()}`;
          index += 1;
          continue;
        }
        break;
      }

      const ListTag = (isOrdered ? 'ol' : 'ul') as ElementType;
      blocks.push(
        <ListTag className="md-list" key={nextKey()} start={isOrdered ? start : undefined}>
          {items.map((item, itemIndex) => (
            <li className="md-li" key={itemIndex}>
              {parseInline(item.text)}
              {item.children.length > 0 && (
                <ListTag className="md-list md-list-nested">
                  {item.children.map((child, childIndex) => (
                    <li className="md-li" key={childIndex}>{parseInline(child)}</li>
                  ))}
                </ListTag>
              )}
            </li>
          ))}
        </ListTag>,
      );
      continue;
    }

    const paragraph: string[] = [line];
    index += 1;
    while (index < lines.length && !isBlank(lines[index]) && !isBlockStart(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(
      <p className="md-p" key={nextKey()}>
        {parseInline(paragraph.join('\n'))}
      </p>,
    );
  }

  return blocks;
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  return <div className={className ? `md ${className}` : 'md'}>{blocks}</div>;
}
