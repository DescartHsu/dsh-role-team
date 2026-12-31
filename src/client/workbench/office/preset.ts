import type { OfficeFigure, OfficeLook } from '../../../shared/index.js'

const styles = [
  ['#4c3548', '#208d8e', '#ffdabd', '#286f77'],
  ['#39324f', '#7258aa', '#ffdbc7', '#72499c'],
  ['#974c32', '#d35455', '#f7bf93', '#96502a'],
  ['#273248', '#3b6eaf', '#b47051', '#573e35'],
  ['#e3e6ff', '#247c91', '#ffe0ce', '#117c99'],
  ['#e7ac64', '#c15b84', '#ffdfbd', '#287065'],
]
export function preset(seed: number, cast: OfficeLook['cast']): OfficeFigure {
  const kind = cast === 'mix' ? (['people', 'cats', 'robots'] as const)[seed % 3] : cast
  const [hairColor, outfit, skin, eyes] = styles[seed % styles.length]
  return {
    kind,
    hair: (['tail', 'bob', 'buns', 'short', 'tail', 'bob'] as const)[seed % 6],
    accessory: (['headset', 'flower', 'none', 'glasses', 'flower', 'glasses'] as const)[seed % 6],
    hairColor,
    outfit,
    skin: kind === 'cats' ? ['#ffb765', '#acb8cc', '#fff1db'][seed % 3] : kind === 'robots' ? '#e9f3ff' : skin,
    eyes,
  }
}
