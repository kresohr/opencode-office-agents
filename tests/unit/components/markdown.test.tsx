import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Markdown } from '../../../src/ui/Markdown';

describe('Markdown', () => {
  it('renders bold as <strong>', () => {
    const { container } = render(<Markdown text="**bold**" />);
    const strong = container.querySelector('strong');
    expect(strong).not.toBeNull();
    expect(strong).toHaveTextContent('bold');
  });

  it('renders inline code as <code>', () => {
    const { container } = render(<Markdown text="run `npm test` now" />);
    const code = container.querySelector('code');
    expect(code).not.toBeNull();
    expect(code).toHaveTextContent('npm test');
  });

  it('renders fenced code blocks as <pre><code> and preserves content', () => {
    const { container } = render(<Markdown text={'```ts\nconst x = 1;\n```'} />);
    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    const code = pre?.querySelector('code');
    expect(code).not.toBeNull();
    expect(code).toHaveTextContent('const x = 1;');
  });

  it('renders unordered and ordered lists', () => {
    const { container } = render(<Markdown text={'- one\n- two\n\n1. first\n2. second'} />);
    expect(container.querySelectorAll('ul li')).toHaveLength(2);
    expect(container.querySelector('ul li')).toHaveTextContent('one');
    expect(container.querySelectorAll('ol li')).toHaveLength(2);
    expect(container.querySelector('ol li')).toHaveTextContent('first');
  });

  it('renders headings', () => {
    const { container } = render(<Markdown text="## Title" />);
    expect(container.querySelector('h2')).toHaveTextContent('Title');
  });

  it('renders raw HTML as literal text without creating script nodes', () => {
    const { container } = render(<Markdown text="<script>alert(1)</script>" />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });

  it('never turns a javascript: link into an anchor or href', () => {
    const { container } = render(<Markdown text="[click](javascript:alert(1))" />);
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('[href]')).toBeNull();
    expect(container.textContent).toContain('click');
  });
});
