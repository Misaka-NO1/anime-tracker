// ===== 追番日记页：所有番的吐槽按时间倒序汇总 + 搜索 + Markdown 导出 =====

import { useMemo, useState } from 'react'
import { BookOpenText, Download, Search, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { CoverImage } from '@/components/CoverImage'
import { DetailDialog } from '@/components/DetailDialog'
import { ExportNotesDialog } from '@/components/ExportNotesDialog'
import { cancelPrefetchSubject, schedulePrefetchSubject } from '@/lib/bangumi'
import { useStore } from '@/store/useStore'
import { STATUS_LABEL, type NoteEntry, type TrackingItem } from '@/types'

interface DiaryEntry extends NoteEntry {
  anime: TrackingItem
}

export default function NotesPage() {
  const { data } = useStore()
  const [detailId, setDetailId] = useState<number | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [query, setQuery] = useState('')

  const entries = useMemo<DiaryEntry[]>(() => {
    const all: DiaryEntry[] = []
    for (const t of data.tracking) {
      const notes = t.notes ?? []
      if (notes.length > 0) {
        for (const n of notes) all.push({ ...n, anime: t })
      } else if (t.comment?.trim()) {
        // 兼容未迁移的旧数据
        all.push({
          id: `legacy-${t.subjectId}`,
          text: t.comment,
          createdAt: t.addedAt,
          episode: 0,
          anime: t,
        })
      }
    }
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }, [data.tracking])

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return entries
    return entries.filter(
      (e) =>
        e.text.toLowerCase().includes(q) ||
        e.anime.cachedMeta.nameCn.toLowerCase().includes(q) ||
        e.anime.cachedMeta.name.toLowerCase().includes(q),
    )
  }, [entries, query])

  const formatTime = (iso: string) => {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    return d.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  }



  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h1 className="text-2xl font-bold tracking-tight">追番日记</h1>
          <span className="text-sm text-muted-foreground">
            {query.trim() ? `匹配 ${filteredEntries.length} / ${entries.length} 条` : `共 ${entries.length} 条`}
          </span>
        </div>

        {entries.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-52">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索番名或感想…"
                className="h-8 pl-8 pr-8 text-sm"
              />
              {query && (
                <button
                  className="absolute top-1/2 right-1 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                  onClick={() => setQuery('')}
                  aria-label="清除搜索"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setExportOpen(true)}
            >
              <Download className="size-3.5" />
              导出 Markdown
            </Button>
          </div>
        )}
      </div>

      {entries.length === 0 ? (
        <Empty className="py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpenText />
            </EmptyMedia>
            <EmptyTitle>还没有写过感想</EmptyTitle>
            <EmptyDescription>打开任意一部在追的番，在详情里「记下」一条吧。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : filteredEntries.length === 0 ? (
        <Empty className="py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>没有匹配「{query.trim()}」的日记</EmptyTitle>
            <EmptyDescription>换个关键词试试。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="relative space-y-3 pl-6">
          {/* 时间轴竖线 */}
          <div aria-hidden className="absolute inset-y-2 left-[8px] w-px bg-border" />
          {filteredEntries.map((e) => (
            <div key={e.id} className="relative">
              <span
                aria-hidden
                className="absolute left-[3px] top-6 z-10 size-2.5 rounded-full bg-primary ring-4 ring-background"
              />
              <Card
                role="button"
                tabIndex={0}
                aria-label={`查看《${e.anime.cachedMeta.nameCn}》详情`}
                className="flex cursor-pointer gap-3 p-3 text-left transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onMouseEnter={() => schedulePrefetchSubject(e.anime.subjectId)}
                onMouseLeave={() => cancelPrefetchSubject(e.anime.subjectId)}
                onFocus={() => schedulePrefetchSubject(e.anime.subjectId)}
                onBlur={() => cancelPrefetchSubject(e.anime.subjectId)}
                onClick={() => setDetailId(e.anime.subjectId)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault()
                    setDetailId(e.anime.subjectId)
                  }
                }}
              >
                <CoverImage
                  src={e.anime.cachedMeta.cover}
                  alt={e.anime.cachedMeta.nameCn}
                  className="h-20 w-14 shrink-0 rounded"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{e.anime.cachedMeta.nameCn}</span>
                    <Badge variant="outline" className="text-xs">
                      {STATUS_LABEL[e.anime.status]}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {e.episode > 0 ? `看到第 ${e.episode} 集 · ` : ''}
                    {formatTime(e.createdAt)}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm">{e.text}</p>
                </div>
              </Card>
            </div>
          ))}
        </div>
      )}

      <DetailDialog
        subjectId={detailId}
        open={detailId !== null}
        onOpenChange={(o) => !o && setDetailId(null)}
      />

      <ExportNotesDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        entries={entries}
      />
    </div>
  )
}
