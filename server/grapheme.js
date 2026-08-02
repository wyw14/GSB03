// 按用户实际看到的「完整字符」（grapheme cluster）计数，避免生僻汉字、
// 带肤色表情、旗帜、家庭组合表情等因 UTF-16 代理对或组合序列被算成多个字。
// Intl.Segmenter 是运行时内置能力，不引入第三方依赖。
let segmenter = null;
function getSegmenter() {
  if (!segmenter) {
    segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
  }
  return segmenter;
}

function countGraphemes(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let count = 0;
  // eslint-disable-next-line no-unused-vars
  for (const _ of getSegmenter().segment(text)) {
    count++;
  }
  return count;
}

module.exports = { countGraphemes };
