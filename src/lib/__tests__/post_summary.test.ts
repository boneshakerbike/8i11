import { describe, expect, it, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import type { StoredPostSummary } from '@/lib/db';
import {
  body_text, clean_summary, complete_sentences, fallback_summary, post_summaries, source_hash,
  SUMMARY_MAX_CHARS, write_summary, type SummaryDeps, type SummaryPost,
} from '@/lib/post_summary';

const GOOD = 'We pushed up the pass in deep snow until the trail vanished under the drifts. '
  + 'Mike wanted to keep going, but I talked him into turning back before dark. '
  + 'We coasted home cold and soaked, and the hot soup at the bottom tasted like the best meal of the year.';

const post = (extra: Partial<SummaryPost> = {}): SummaryPost => ({
  post_id: '1234.snow',
  title: 'Snow on the Pass',
  subtitle: null,
  content_html: '<p>Snow on the pass. We turned back.</p>',
  ...extra,
});

describe('body_text', () => {
  it('gives one paragraph per line, without tags, entities decoded', () => {
    expect(body_text('<p>One &amp; <a href="x">two</a>.</p><figure><img src="a.jpg"><figcaption>Cap</figcaption></figure><p>  Three\n four. </p>'))
      .toBe('One & two.\nCap\nThree four.');
    expect(body_text(null)).toBe('');
  });
});

describe('complete_sentences', () => {
  it('keeps whole sentences within the limit, at most 3', () => {
    expect(complete_sentences('One. Two! Three? Four.', 100)).toBe('One. Two! Three?');
    expect(complete_sentences('One here. Two here.', 12)).toBe('One here.');
    expect(complete_sentences('No end in sight', 100)).toBe('');
  });

  it('does not end on an ellipsis or an abbreviation', () => {
    expect(complete_sentences('We rode up Mt. Snow. Then home...', 100)).toBe('We rode up Mt. Snow.');
    expect(complete_sentences('We waited... and waited', 100)).toBe('');
  });
});

describe('clean_summary', () => {
  it('keeps a good answer as it is', () => {
    expect(GOOD.length).toBeGreaterThan(250);
    expect(GOOD.length).toBeLessThanOrEqual(400);
    expect(clean_summary(GOOD)).toBe(GOOD);
  });

  it('makes one plain line: no markdown, HTML, label, wrapping quotes, tabs or line breaks', () => {
    expect(clean_summary('Summary: "We **rode** to\tthe <b>lake</b>.\n\nIt was *cold*."'))
      .toBe('We rode to the lake. It was cold.');
    expect(clean_summary('# Big day\n- We rode [the ridge](https://x.com). Then `home`.')).toBe('Big day We rode the ridge. Then home.');
  });

  it('cuts a long answer at a whole sentence within 400 characters', () => {
    const long = `${GOOD} ${'Then we rode some more along the river trail. '.repeat(5)}`;
    const out = clean_summary(long);
    expect(out).toBe(GOOD);
  });

  it('never ends with "..." and keeps at most 3 sentences', () => {
    expect(clean_summary('We left early. We rode far. We got lost. Then...')).toBe('We left early. We rode far. We got lost.');
    expect(clean_summary('One. Two. Three. Four.')).toBe('One. Two. Three.');
  });

  it('stays within 450 characters when one long sentence is all there is', () => {
    const one = `${'We rode and rode '.repeat(25).trim()}.`;
    expect(one.length).toBeGreaterThan(400);
    expect(one.length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS);
    expect(clean_summary(one)).toBe(one);
    expect(clean_summary(`${'We rode and rode '.repeat(40).trim()}.`)).toBe('');
  });

  it('rejects an answer about the post instead of what happened', () => {
    expect(clean_summary('In this post I describe a ride. It was fun.')).toBe('');
    expect(clean_summary('A blog post about snow. It was deep.')).toBe('');
    expect(clean_summary('The post office was closed, so we rode on.')).toBe('The post office was closed, so we rode on.');
  });

  it('rejects an answer with no full sentence', () => {
    expect(clean_summary('')).toBe('');
    expect(clean_summary('Apex Falls')).toBe('');
  });
});

describe('fallback_summary', () => {
  it('uses the body first, then the subtitle, then the title', () => {
    expect(fallback_summary(post({ subtitle: 'A cold day' }))).toEqual({ summary: 'Snow on the pass. We turned back.', source: 'body' });
    expect(fallback_summary(post({ subtitle: 'A cold day', content_html: '<p>Apex Falls</p>' }))).toEqual({ summary: 'A cold day', source: 'subtitle' });
    expect(fallback_summary(post({ content_html: null }))).toEqual({ summary: 'Snow on the Pass', source: 'title' });
  });

  it('stays within 450 characters', () => {
    const { summary } = fallback_summary(post({ content_html: null, subtitle: 'word '.repeat(200) }));
    expect(summary.length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS);
    expect(summary).not.toMatch(/…|\.\.\.$/);
  });
});

describe('source_hash', () => {
  it('changes when the post changes', () => {
    expect(source_hash(post())).toBe(source_hash(post()));
    expect(source_hash(post({ content_html: '<p>Edited.</p>' }))).not.toBe(source_hash(post()));
    expect(source_hash(post({ subtitle: 'New' }))).not.toBe(source_hash(post()));
  });
});

describe('write_summary', () => {
  const reply = (text: string, stop_reason = 'end_turn') => ({
    stop_reason,
    content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }],
  });
  const client_with = (...replies: unknown[]) => {
    const create = vi.fn();
    for (const r of replies) {
      if (r instanceof Error) create.mockRejectedValueOnce(r);
      else create.mockResolvedValueOnce(r);
    }
    return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
  };

  it('asks once and returns the cleaned answer', async () => {
    const { client, create } = client_with(reply(`"${GOOD}"`));
    await expect(write_summary(client, post({ subtitle: 'A cold day' }))).resolves.toBe(GOOD);
    expect(create).toHaveBeenCalledTimes(1);
    const [params] = create.mock.calls[0];
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    expect(params.messages[0].content).toBe('<post>\nTitle: Snow on the Pass\nSubtitle: A cold day\n\nSnow on the pass. We turned back.\n</post>');
  });

  it('asks a second time when the first answer is unusable, then gives up', async () => {
    const twice = client_with(reply('In this post I ride. Fun.'), reply(GOOD));
    await expect(write_summary(twice.client, post())).resolves.toBe(GOOD);
    const never = client_with(reply('Apex Falls'), reply('', 'max_tokens'));
    await expect(write_summary(never.client, post())).resolves.toBeNull();
    expect(never.create).toHaveBeenCalledTimes(2);
  });

  it('is null when every model declined', async () => {
    const { client, create } = client_with(reply('', 'refusal'));
    await expect(write_summary(client, post())).resolves.toBeNull();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('throws API errors, so the summary is tried again later', async () => {
    const { client } = client_with(new Error('overloaded'));
    await expect(write_summary(client, post())).rejects.toThrow('overloaded');
  });
});

describe('post_summaries', () => {
  const deps = (stored: StoredPostSummary[] = [], write: SummaryDeps['write'] = async () => GOOD) => {
    const saved: StoredPostSummary[] = [];
    const d = {
      load: vi.fn(async () => new Map(stored.map(r => [r.post_id, r]))),
      save: vi.fn(async (row: StoredPostSummary) => { saved.push(row); }),
      write: vi.fn(write),
    };
    return { d, saved };
  };

  it('uses a stored summary for an unchanged post without asking Claude', async () => {
    const p = post();
    const { d } = deps([{ post_id: p.post_id, source_hash: source_hash(p), summary: 'Stored.', source: 'ai' }]);
    const { summaries } = await post_summaries([p], { deps: d });
    expect(summaries.get(p.post_id)).toBe('Stored.');
    expect(d.write).not.toHaveBeenCalled();
    expect(d.save).not.toHaveBeenCalled();
  });

  it('writes and stores a summary for a new or edited post', async () => {
    const p = post();
    const { d, saved } = deps([{ post_id: p.post_id, source_hash: 'old', summary: 'Old.', source: 'ai' }]);
    const { summaries } = await post_summaries([p], { deps: d });
    expect(summaries.get(p.post_id)).toBe(GOOD);
    expect(saved).toEqual([{ post_id: p.post_id, source_hash: source_hash(p), summary: GOOD, source: 'ai' }]);
  });

  it('stores the fallback when Claude declines, so it is not asked again', async () => {
    const { d, saved } = deps([], async () => null);
    const { summaries } = await post_summaries([post()], { deps: d });
    expect(summaries.get('1234.snow')).toBe('Snow on the pass. We turned back.');
    expect(saved[0]).toMatchObject({ summary: 'Snow on the pass. We turned back.', source: 'body' });
  });

  it('does not ask Claude about a post with no body text', async () => {
    const { d, saved } = deps();
    const { summaries } = await post_summaries([post({ subtitle: 'Apex Falls', content_html: '<p><img src="https://x.com/a.jpg"></p>' })], { deps: d });
    expect(summaries.get('1234.snow')).toBe('Apex Falls');
    expect(d.write).not.toHaveBeenCalled();
    expect(saved[0]).toMatchObject({ source: 'subtitle' });
  });

  it('uses the fallback and stores nothing when Claude fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { d } = deps([], async () => { throw new Error('timeout'); });
    const { summaries } = await post_summaries([post()], { deps: d });
    expect(summaries.get('1234.snow')).toBe('Snow on the pass. We turned back.');
    expect(d.save).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('uses fallbacks without asking Claude when the stored summaries cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { d } = deps();
    d.load.mockRejectedValueOnce(new Error('db down'));
    const { summaries } = await post_summaries([post()], { deps: d });
    expect(summaries.get('1234.snow')).toBe('Snow on the pass. We turned back.');
    expect(d.write).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('answers with the fallback after wait_ms and stores the summary when it arrives', async () => {
    let finish: (text: string) => void = () => {};
    const { d, saved } = deps([], () => new Promise(resolve => { finish = resolve; }));
    const { summaries, pending } = await post_summaries([post()], { deps: d, wait_ms: 5 });
    expect(summaries.get('1234.snow')).toBe('Snow on the pass. We turned back.');
    expect(saved).toEqual([]);
    finish(GOOD);
    await pending;
    expect(saved[0]).toMatchObject({ summary: GOOD, source: 'ai' });
  });
});
