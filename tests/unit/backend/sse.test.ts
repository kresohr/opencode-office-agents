// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { extractSseFrames, parseSseFrame } from '../../../electron/lib/sse';

describe('extractSseFrames', () => {
  it('extracts a single complete frame', () => {
    const { frames, rest } = extractSseFrames('data: {"type":"x"}\n\n');
    expect(frames).toEqual(['data: {"type":"x"}']);
    expect(rest).toBe('');
  });

  it('extracts multiple frames from one buffer', () => {
    const { frames, rest } = extractSseFrames('data: a\n\ndata: b\n\ndata: c\n\n');
    expect(frames).toEqual(['data: a', 'data: b', 'data: c']);
    expect(rest).toBe('');
  });

  it('handles CRLF blank-line delimiters', () => {
    const { frames, rest } = extractSseFrames('data: {"type":"x"}\r\n\r\n');
    expect(frames).toEqual(['data: {"type":"x"}']);
    expect(rest).toBe('');
  });

  it('preserves a partial tail in rest', () => {
    const { frames, rest } = extractSseFrames('data: {"type":"x"}\n\ndata: partial');
    expect(frames).toEqual(['data: {"type":"x"}']);
    expect(rest).toBe('data: partial');
  });

  it('completes frames split across two chunks', () => {
    const full = 'data: {"type":"a"}\n\ndata: {"type":"b"}\n\n';
    const split = full.indexOf('data: {"type":"b"');
    const first = extractSseFrames(full.slice(0, split));
    expect(first.frames).toEqual(['data: {"type":"a"}']);

    const second = extractSseFrames(first.rest + full.slice(split));
    expect(second.frames).toEqual(['data: {"type":"b"}']);
    expect(second.rest).toBe('');
  });

  it('keeps a lone trailing carriage return so a split CRLF is recovered', () => {
    const first = extractSseFrames('data: {"type":"a"}\r');
    expect(first.frames).toEqual([]);
    expect(first.rest).toBe('data: {"type":"a"}\r');

    // The CRLF delimiter was split between chunks: the rest of it arrives next.
    const second = extractSseFrames(`${first.rest}\n\r\n`);
    expect(second.frames).toEqual(['data: {"type":"a"}']);
    expect(second.rest).toBe('');
  });
});

describe('parseSseFrame', () => {
  it('parses a simple data frame with a string type', () => {
    expect(parseSseFrame('data: {"type":"server.connected","properties":{}}')).toEqual({
      type: 'server.connected',
      properties: {},
    });
  });

  it('strips exactly one leading space after data:', () => {
    expect(parseSseFrame('data:{"type":"x"}')).toEqual({ type: 'x' });
    expect(parseSseFrame('data:  {"type":"x"}')).toEqual({ type: 'x' });
  });

  it('joins multiple data lines with newlines', () => {
    const frame = 'data: {\ndata: "type": "x",\ndata: "properties": { "a": 1 }\ndata: }';
    expect(parseSseFrame(frame)).toEqual({ type: 'x', properties: { a: 1 } });
  });

  it('ignores event id and comment lines', () => {
    const frame = ': keep-alive\nevent: message\nid: 42\ndata: {"type":"x"}';
    expect(parseSseFrame(frame)).toEqual({ type: 'x' });
  });

  it('returns null for frames without data lines', () => {
    expect(parseSseFrame('event: ping\nid: 7\n: comment')).toBeNull();
    expect(parseSseFrame('')).toBeNull();
  });

  it('returns null for malformed JSON', () => {
    expect(parseSseFrame('data: {not json')).toBeNull();
    expect(parseSseFrame('data: ')).toBeNull();
  });

  it('returns null for JSON that is not an object with a string type', () => {
    expect(parseSseFrame('data: {"foo":1}')).toBeNull();
    expect(parseSseFrame('data: {"type":5}')).toBeNull();
    expect(parseSseFrame('data: [1,2,3]')).toBeNull();
    expect(parseSseFrame('data: "hello"')).toBeNull();
    expect(parseSseFrame('data: null')).toBeNull();
  });

  it('tolerates CRLF within a frame', () => {
    expect(parseSseFrame('data: {"type":"x"}\r\n')).toEqual({ type: 'x' });
  });
});
