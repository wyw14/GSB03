const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

function countGraphemes(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let count = 0;
  for (const _ of segmenter.segment(text)) {
    count++;
  }
  return count;
}

module.exports = { countGraphemes };
