import type { CSSProperties, ReactNode } from 'react'
import { BriefcaseBusiness, BookOpen, CodeXml, Compass, Folder, House, Music2, Palette } from 'lucide-react'
import type { Workspace } from '../shared/types'
import { icons } from '../shared/workspaces'

const glyphs = { folder: Folder, briefcase: BriefcaseBusiness, book: BookOpen, code: CodeXml,
  home: House, compass: Compass, palette: Palette, music: Music2 }

export function Glyph({ name, size = 19 }: { name: string, size?: number }) {
  const Symbol = glyphs[icons.find(key => key === name) ?? 'folder']
  return <Symbol size={size} strokeWidth={1.9} />
}

export const hue = (color: string) => ({ '--hue': color } as CSSProperties)
export function Mark({ item }: { item: Pick<Workspace, 'icon' | 'color'> }) {
  return <span className="mark" style={hue(item.color)}><Glyph name={item.icon} /></span>
}

export function IconButton({ label, onClick, children, active = false }: {
  label: string; onClick: () => void; children: ReactNode; active?: boolean
}) {
  return <button type="button" className={'icon-button' + (active ? ' on' : '')} aria-label={label}
    title={label} onClick={onClick}>{children}</button>
}
