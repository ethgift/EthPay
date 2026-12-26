import { typedTexts } from '../typedTexts';

/** What was typed on runs that sent a step, kept in memory to be looked at with what is typed next (audits L14, A2-L66). */
beforeEach(() => typedTexts.forget());

it('keeps what was typed for every recipe in one place (A2-L66)', () => {
  // As two runs of two different recipes that each sent a step.
  typedTexts.keep(['abandon ability able about above absent']);
  typedTexts.keep(['absorb abstract absurd abuse access accident']);
  expect(typedTexts.of()).toEqual(['abandon ability able about above absent', 'absorb abstract absurd abuse access accident']);
});

it('keeps the same text once, and only the last few', () => {
  typedTexts.keep(['a', 'a']);
  typedTexts.keep(['a']);
  expect(typedTexts.of()).toEqual(['a']);
  for (let i = 0; i < 20; i++) typedTexts.keep([`t${i}`]);
  expect(typedTexts.of()).toHaveLength(12);
  expect(typedTexts.of().at(-1)).toBe('t19');
});
