// Product codes must survive punctuation tokenization. Do not treat an attached letter,
// digit or revision segment as a word boundary. Han text may directly surround a code.
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[‐‑‒–—−]/g, '-')
const token = /[a-z0-9]+(?:[-_.][a-z0-9]+)*/g
const quantity = /^\d+(?:\.\d+)?(?:mm|cm|m|km|kg|g|mg|lb|h|s|min|rpm|hz|v|w|kw|bar|kpa|mpa|n|kn|pcs)$/
const ignored = new Set((
  'am an are as at be by can could do does for from has have how if in is it me of on or please ' +
  'tell that the this to was what when where which who why will with would you your ' +
  '你好 请问 帮我 请查 查下 查询 这个 那个 一下 什么 怎么 如何 是什 有什 的是 的吗 可以 是否 有没有'
).split(' '))

function identifiers(text: string) {
  return new Set((text.match(token) ?? []).filter(value =>
    /[0-9]/.test(value) && /[a-z]/.test(value) && !quantity.test(value) || /^\d{5,}$/.test(value)))
}

function keywords(text: string) {
  const words = new Set<string>()
  for (const [part] of text.matchAll(/[\p{Script=Han}]+|[a-z0-9]{2,}/gu)) {
    if (/^[a-z0-9]/.test(part)) {
      if (!ignored.has(part) && !/^\d+$/.test(part)) words.add(part)
    } else {
      for (let i = 1; i < part.length; i++) {
        const pair = part.slice(i - 1, i + 1)
        if (!ignored.has(pair)) words.add(pair)
      }
    }
  }
  return words
}

export function recallQuery(question: string) {
  const query = normalize(question)
  const codes = [...identifiers(query)].slice(0, 16)
  const terms = [...keywords(query)].slice(0, 40)
  function score(body: string, title = '') {
    const text = normalize(body)
    const heading = normalize(title)
    let exact = 0
    if (codes.length) {
      // A generic topic or a shared heading cannot override a different code in the fact.
      const own = identifiers(text)
      const mentioned = own.size ? own : identifiers(heading)
      exact = codes.filter(code => mentioned.has(code)).length
      if (!exact) return 0
    }
    const present = keywords(heading + ' ' + text)
    return exact * (terms.length + 1) + terms.filter(t => present.has(t)).length
  }
  return { codes, terms, score }
}
