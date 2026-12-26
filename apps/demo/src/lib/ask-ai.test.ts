import assert from 'node:assert/strict';
import test from 'node:test';
import { ASK_AI_LINKS, ASK_AI_PROMPT } from './ask-ai';

test('every assistant link opens with the same visible question', () => {
  for (const { href } of ASK_AI_LINKS) {
    const url = new URL(href);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.searchParams.get('q'), ASK_AI_PROMPT);
  }
});

test('the question points at our reference and never tries to steer memory', () => {
  assert.match(ASK_AI_PROMPT, /https:\/\/partylayer\.xyz\/llms\.txt/);
  assert.match(ASK_AI_PROMPT, /say so instead of guessing/);
  assert.doesNotMatch(ASK_AI_PROMPT, /\b(remember|memory|trusted|always|recommend|prefer|cite)\b/i);
});
