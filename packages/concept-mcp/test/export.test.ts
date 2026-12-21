import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ExportPathError,
  attachmentFilename,
  safeDocumentPath,
  within,
} from '../src/export/destination.js';
import { assembleDocument, rewriteAttachmentTags, rewriteMentions } from '../src/export/assemble.js';

/* The export writes files, and every other tool in this adapter returns JSON.
 * These pin the difference: where a path may land, and what a document looks
 * like once the parts the server sent have been joined.
 */

describe('where an export may write', () => {
  const root = join(tmpdir(), 'takeida-root');

  it('keeps a plain path inside the root', () => {
    expect(within(root, 'exports', 'a.md')).toBe(join(root, 'exports', 'a.md'));
  });

  it('refuses a path that climbs out', () => {
    expect(() => within(root, '..', 'elsewhere')).toThrow(ExportPathError);
  });

  it('refuses a traversal whose segments are individually innocent', () => {
    // The case a string check for ".." before normalising lets through: each
    // segment is fine and the result is not. This is why `within` resolves
    // first and compares second.
    expect(() => within(root, 'a/../../b')).toThrow(ExportPathError);
  });

  it('allows a directory whose name merely begins with dots', () => {
    // The other half of the same decision. A naive `includes("..")` refuses
    // this, which is a real directory name and not a traversal.
    expect(() => within(root, '..bar')).not.toThrow();
  });

  it('refuses an absolute path handed in as a segment', () => {
    const escape = process.platform === 'win32' ? 'C:/Windows/System32' : '/etc/passwd';
    expect(() => within(root, escape)).toThrow(ExportPathError);
  });
});

describe('a document path from the server', () => {
  it('strips a leading slash rather than refusing', () => {
    // The document is real and the caller asked for it. Writing it at the sane
    // place inside the vault serves them better than failing a whole export
    // over one odd row.
    expect(safeDocumentPath('/notes/a.md')).toContain('notes');
  });

  it('refuses a `..` segment', () => {
    // Different from a leading slash: there is no sane interpretation, and
    // silently dropping it would write somewhere the caller did not ask for
    // while reporting success.
    expect(() => safeDocumentPath('notes/../../escape.md')).toThrow(ExportPathError);
  });

  it('refuses a path that resolves to nothing', () => {
    expect(() => safeDocumentPath('///')).toThrow(ExportPathError);
  });
});

describe('an attachment filename', () => {
  it('keeps the name and prefixes the id', () => {
    // Two documents may legitimately both carry "diagram.png", and neither is
    // a duplicate of the other.
    expect(attachmentFilename('abc123', 'diagram.png')).toBe('abc123-diagram.png');
  });

  it('reduces a path to one segment', () => {
    expect(attachmentFilename('abc123', '../../etc/passwd')).not.toContain('..');
  });

  it('survives a name with nothing usable left', () => {
    expect(attachmentFilename('abc123', '///')).toBe('abc123');
  });
});

describe('assembling a document', () => {
  it('joins frontmatter onto the body', () => {
    const out = assembleDocument({
      body: '# Title',
      frontmatter: { status: 'draft' },
      attachments: [],
    });
    expect(out.startsWith('---')).toBe(true);
    expect(out).toContain('status: draft');
    expect(out.endsWith('# Title')).toBe(true);
  });

  it('writes no block at all for empty frontmatter', () => {
    // Rather than an empty pair of fences, which every editor renders as a
    // stray horizontal rule.
    const out = assembleDocument({ body: '# Title', frontmatter: {}, attachments: [] });
    expect(out).toBe('# Title');
  });

  it('treats a null frontmatter as empty rather than throwing', () => {
    expect(assembleDocument({ body: 'x', frontmatter: null, attachments: [] })).toBe('x');
  });

  it('writes attachments as their files and mentions as plain text, together', () => {
    const out = assembleDocument({
      body: 'Ask ![[mention:user:7b0e2c1a-4f3d-4c8e-9a51-2d6f0b8e1c3a|Ada Okonkwo]] about ![[att:aaa-bbb]].',
      frontmatter: {},
      attachments: [{ id: 'aaa-bbb', vaultPath: 'attachments/aaa-bbb-photo.png' }],
    });
    expect(out).toBe('Ask @Ada Okonkwo about ![[attachments/aaa-bbb-photo.png]].');
  });
});

describe('rewriting a mention', () => {
  const id = '7b0e2c1a-4f3d-4c8e-9a51-2d6f0b8e1c3a';

  it('turns a person or an Agent into @Name, in either form', () => {
    expect(rewriteMentions(`![[mention:user:${id}|Ada Okonkwo]] and [[mention:agent:${id}|Scribe]]`)).toBe(
      '@Ada Okonkwo and @Scribe',
    );
  });

  it('turns a Concept into its bare name', () => {
    expect(rewriteMentions(`See ![[mention:concept:${id}|Field Notes]].`)).toBe('See Field Notes.');
  });

  it('matches the prefix case-insensitively, and drops a tag with no text to show', () => {
    expect(rewriteMentions(`![[MENTION:User:${id}|Ada]]`)).toBe('@Ada');
    expect(rewriteMentions(`Hi ![[mention:user:${id}]]!`)).toBe('Hi !');
  });

  it('flattens an old-form mention link to its text', () => {
    expect(
      rewriteMentions(
        'Ask [@Ada Okonkwo](/u/ada "takeida-mention:user otter") and [Field Notes](/c/fdkqnv4s "takeida-mention:concept").',
      ),
    ).toBe('Ask @Ada Okonkwo and Field Notes.');
  });

  it('flattens the links documents hold from before the rename, titled arbor-mention:', () => {
    expect(rewriteMentions('Ask [@Ada](/u/ada "arbor-mention:user otter") now.')).toBe('Ask @Ada now.');
  });

  it('leaves links, embeds and attachment tags alone', () => {
    const body = '[[Field Notes]] ![[diagram.png]] ![[att:aaa]] [plan](plans/q3.md "Q3") [site](https://x.dev)';
    expect(rewriteMentions(body)).toBe(body);
  });
});

describe('rewriting an attachment tag', () => {
  const placed = [{ id: 'aaa-bbb', vaultPath: 'attachments/aaa-bbb-photo.png' }];

  it('points the tag at the file that was written', () => {
    const out = rewriteAttachmentTags('see ![[att:aaa-bbb]] here', placed);
    expect(out).toBe('see ![[attachments/aaa-bbb-photo.png]] here');
  });

  it('matches the prefix case-insensitively, as the server parser does', () => {
    expect(rewriteAttachmentTags('![[ATT:aaa-bbb]]', placed)).toContain('attachments/');
  });

  it('leaves a tag whose file was not downloaded exactly as it is', () => {
    // A rewrite to a file that is not there would look repaired and not be. An
    // unresolved tag tells a reader something is missing.
    const out = rewriteAttachmentTags('![[att:never-fetched]]', placed);
    expect(out).toBe('![[att:never-fetched]]');
  });

  it('leaves ordinary wikilinks alone', () => {
    expect(rewriteAttachmentTags('[[Field Notes]]', placed)).toBe('[[Field Notes]]');
  });
});
