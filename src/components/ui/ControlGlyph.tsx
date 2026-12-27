// Static, single-weight Phosphor artwork shared by the composer and plugin controls.
type Glyph = 'TextAa' | 'TextB' | 'TextItalic' | 'TextStrikethrough' | 'TextH' | 'ListBullets' | 'ListNumbers' | 'Quotes' | 'Code' | 'CodeBlock' | 'CheckSquare' | 'Eye' | 'LinkSimple' | 'Waveform' | 'Ranking' | 'Cpu' | 'ChatCircle' | 'PlugsConnected'

export function ControlGlyph({ name, size = 16 }: { name: Glyph; size?: number }) {
  return <svg width={size} height={size} fill="currentColor" viewBox="0 0 256 256" aria-hidden="true">
    <use href={'/icons/control-glyphs.svg#' + name}/>
  </svg>
}
