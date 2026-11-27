// ===== 详情弹层：Bangumi 公共信息 + 我的记录 + 手动微调放送信息与编辑感想 =====

import { useEffect, useState } from 'react'
import { Check, ExternalLink, Minus, Pencil, Plus, Star, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CoverImage } from '@/components/CoverImage'
import { useConfirm } from '@/components/ConfirmProvider'
import { fetchSubject, getCachedSubject } from '@/lib/bangumi'
import { WEEKDAY_LABELS, weekdayLabel, weekdayOf } from '@/lib/season'
import { useStore } from '@/store/useStore'
import { STATUS_LABEL, type BgmSubject, type WatchStatus } from '@/types'

interface Props {
  subjectId: number | null
  /** 详情请求失败时的回退基础信息（来自列表/缓存） */
  fallback?: Partial<BgmSubject>
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function DetailDialog({ subjectId, fallback, open, onOpenChange }: Props) {
  const {
    data, updateTracking, patchTrackingLocal, untrack,
    incProgress, decProgress, addNote, editNote, removeNote,
  } = useStore()
  const confirm = useConfirm()
  const [subject, setSubject] = useState<BgmSubject | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [noteDraft, setNoteDraft] = useState('')
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [editingNoteText, setEditingNoteText] = useState('')

  const tracking = data.tracking.find((t) => t.subjectId === subjectId)
  // 同步命中缓存：弹窗首帧即可拿到完整详情，无需等 useEffect 触发二次渲染
  const syncCached = open && subjectId && subjectId > 0 ? getCachedSubject(subjectId) : null

  useEffect(() => {
    setNoteDraft('')
    setEditingNoteId(null)
    setEditingNoteText('')

    if (!open || !subjectId || subjectId < 0) {
      setSubject(null)
      setLoadingDetail(false)
      return
    }

    const syncTotalEpisodes = (s: BgmSubject) => {
      // 搜索 API 经常不返回 total_episodes/eps，导致 cachedMeta 里为 0 显示 "?"。
      // 详情 API 会返回完整数据 —— 顺带补全总集数和首播日期，让放送表能更准确判断是否已完结。
      // 仅改本地（下次任意保存顺带持久化），避免"打开弹窗"就触发一次 GitHub 写入
      const currentTracking = useStore.getState().data.tracking.find((t) => t.subjectId === subjectId)
      if (currentTracking) {
        const fetchedTotal = s.total_episodes || s.eps || 0
        const needTotal = fetchedTotal > 0 && currentTracking.cachedMeta.totalEpisodes === 0
        const needDate = Boolean(s.date && !currentTracking.cachedMeta.airDate)
        if (needTotal || needDate) {
          patchTrackingLocal(subjectId, {
            cachedMeta: {
              ...currentTracking.cachedMeta,
              ...(needTotal ? { totalEpisodes: fetchedTotal } : {}),
              ...(needDate ? { airDate: s.date } : {}),
            },
          })
        }
      }
    }

    const cached = getCachedSubject(subjectId)
    if (cached) {
      setSubject(cached.subject)
      syncTotalEpisodes(cached.subject)
      if (cached.fresh) {
        setLoadingDetail(false)
        return
      }
    } else {
      setSubject(null)
    }

    let cancelled = false
    // 已有过期缓存时直接展示旧数据并静默后台刷新，不显示骨架屏
    setLoadingDetail(!cached)
    fetchSubject(subjectId, { force: Boolean(cached && !cached.fresh) })
      .then((s) => {
        if (cancelled) return
        setSubject(s)
        syncTotalEpisodes(s)
      })
      .catch(() => {
        if (cancelled) return
        if (!cached && fallback) setSubject(fallback as BgmSubject)
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, subjectId]) // eslint-disable-line react-hooks/exhaustive-deps

  const info =
    (subject?.id === subjectId ? subject : null) ??
    syncCached?.subject ??
    (fallback as BgmSubject | undefined)
  const name = info?.name_cn || info?.name || tracking?.cachedMeta.nameCn || '未知番剧'
  const subName = info?.name_cn && info?.name ? info.name : ''
  // 列表页已缓存的中/小图作为 0 延迟占位底图，高清大图加载完后再无缝替换
  const placeholderCover =
    fallback?.images?.medium ||
    fallback?.images?.common ||
    tracking?.cachedMeta.cover ||
    info?.images?.medium ||
    info?.images?.common ||
    ''
  const cover =
    info?.images?.large || info?.images?.common || tracking?.cachedMeta.cover || ''
  const total = tracking?.cachedMeta.totalEpisodes || info?.total_episodes || info?.eps || 0
  // 优先用缓存的放送星期；缺失时从首播日期推算（列表卡片同款算法）
  const weekday = tracking?.cachedMeta.airWeekday ?? (info?.date ? weekdayOf(info.date) : null)

  const notes = tracking?.notes ?? []
  // 兼容旧数据：尚未迁移时把 comment 当作一条吐槽展示
  const displayNotes =
    notes.length > 0
      ? notes
      : tracking?.comment?.trim()
        ? [
            {
              id: 'legacy-comment',
              text: tracking.comment,
              createdAt: tracking.addedAt,
              episode: 0,
            },
          ]
        : []

  const handleInc = async () => {
    if (!subjectId) return
    const { reachedTotal, promotedToWatching } = incProgress(subjectId)
    if (promotedToWatching) {
      toast.success(`已自动将《${name}》移入「在看」`, {
        action: {
          label: '撤销',
          onClick: () => updateTracking(subjectId, { status: 'want' }),
        },
      })
    }
    if (
      reachedTotal &&
      (await confirm({
        title: '已到达总集数',
        description: '是否标记为「看完」？',
        confirmText: '标记为看完',
      }))
    ) {
      updateTracking(subjectId, { status: 'watched' })
      toast.success('已标记为看完 🎉')
    }
  }

  const submitNote = () => {
    if (!subjectId || !noteDraft.trim()) return
    addNote(subjectId, noteDraft)
    setNoteDraft('')
  }

  const saveEditNote = () => {
    if (!subjectId || !editingNoteId || !editingNoteText.trim()) return
    editNote(subjectId, editingNoteId, editingNoteText)
    setEditingNoteId(null)
    setEditingNoteText('')
  }

  const formatNoteTime = (iso: string) => {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    return d.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="pr-6">
            {name}
            {subName && <span className="ml-2 text-sm font-normal text-muted-foreground">{subName}</span>}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4 sm:flex-row">
          <CoverImage
            src={cover}
            placeholderSrc={placeholderCover}
            eager
            alt={name}
            className="aspect-[3/4] w-full shrink-0 rounded-md sm:w-44"
          />

          <div className="flex-1 space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              {info?.rating?.score ? (
                <Badge variant="secondary" className="gap-1">
                  <Star className="star-icon size-3" />
                  {info.rating.score.toFixed(1)}
                  {info.rating.total > 0 && (
                    <span className="text-muted-foreground">({info.rating.total}人)</span>
                  )}
                </Badge>
              ) : loadingDetail ? (
                <Skeleton className="h-5 w-16 rounded-full" />
              ) : (
                <Badge variant="outline">暂无评分</Badge>
              )}
              {info?.rank ? <Badge variant="outline">Rank #{info.rank}</Badge> : null}
              {subjectId && subjectId > 0 && (
                <a
                  href={`https://bgm.tv/subject/${subjectId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  Bangumi
                  <ExternalLink className="size-3" />
                </a>
              )}
            </div>

            <div className="text-muted-foreground">
              {weekday ? `${weekdayLabel(weekday)}更新` : '放送星期未知'}
              {' · '}
              {total > 0 ? `全 ${total} 话` : '全 ? 话（连载中）'}
              {info?.date ? ` · ${info.date} 首播` : ''}
            </div>

            {info?.tags && info.tags.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {info.tags.slice(0, 10).map((t) => (
                  <Badge key={t.name} variant="outline" className="text-xs">
                    {t.name}
                  </Badge>
                ))}
              </div>
            ) : loadingDetail ? (
              <div className="flex gap-1.5">
                <Skeleton className="h-5 w-12 rounded-full" />
                <Skeleton className="h-5 w-14 rounded-full" />
                <Skeleton className="h-5 w-10 rounded-full" />
              </div>
            ) : null}

            {info?.summary ? (
              <p className="max-h-32 overflow-y-auto rounded-md bg-muted/50 p-2 leading-relaxed text-muted-foreground">
                {info.summary}
              </p>
            ) : loadingDetail ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : null}
          </div>
        </div>

        {tracking && (
          <div className="space-y-3 border-t pt-4">
            <h3 className="text-sm font-semibold">我的记录</h3>

            <div className="flex flex-wrap items-center gap-3">
              <Select
                value={tracking.status}
                onValueChange={(v) => updateTracking(tracking.subjectId, { status: v as WatchStatus })}
              >
                <SelectTrigger className="w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(STATUS_LABEL) as WatchStatus[]).map((s) => (
                    <SelectItem key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground">
                  进度 {tracking.progress}/{total > 0 ? total : '?'}
                </span>
                <Button size="sm" variant="outline" onClick={handleInc}>
                  <Plus className="size-3.5" /> +1
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={tracking.progress <= 0}
                  onClick={() => decProgress(tracking.subjectId)}
                  title="点错了就 -1"
                >
                  <Minus className="size-3.5" />
                </Button>
              </div>

              <Select
                value={tracking.myRating > 0 ? String(tracking.myRating) : ''}
                onValueChange={(v) => updateTracking(tracking.subjectId, { myRating: Number(v) })}
              >
                <SelectTrigger className="w-32">
                  <SelectValue placeholder="我的评分" />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n} 分
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 手动修正更新星期和总集数（解决中日时差跨日或连载集数未补全的问题） */}
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <div className="flex items-center gap-1.5">
                <span>更新日</span>
                <Select
                  value={tracking.cachedMeta.airWeekday ? String(tracking.cachedMeta.airWeekday) : 'none'}
                  onValueChange={(v) =>
                    updateTracking(tracking.subjectId, {
                      cachedMeta: {
                        ...tracking.cachedMeta,
                        airWeekday: v === 'none' ? null : Number(v),
                      },
                    })
                  }
                >
                  <SelectTrigger className="h-7 w-24 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">待定</SelectItem>
                    {WEEKDAY_LABELS.map((label, i) => (
                      <SelectItem key={label} value={String(i + 1)}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-1.5">
                <span>总集数</span>
                <Input
                  type="number"
                  min={0}
                  placeholder="未知"
                  className="h-7 w-20 text-xs"
                  value={tracking.cachedMeta.totalEpisodes > 0 ? tracking.cachedMeta.totalEpisodes : ''}
                  onChange={(e) => {
                    const v = e.target.value === '' ? 0 : parseInt(e.target.value, 10)
                    if (Number.isFinite(v) && v >= 0) {
                      updateTracking(tracking.subjectId, {
                        cachedMeta: { ...tracking.cachedMeta, totalEpisodes: v },
                      })
                    }
                  }}
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span>放送状态</span>
                <Select
                  value={
                    tracking.cachedMeta.airFinished === true
                      ? 'finished'
                      : tracking.cachedMeta.airFinished === false
                        ? 'airing'
                        : 'auto'
                  }
                  onValueChange={(v) => {
                    const nextMeta = { ...tracking.cachedMeta }
                    if (v === 'auto') delete nextMeta.airFinished
                    else nextMeta.airFinished = v === 'finished'
                    updateTracking(tracking.subjectId, { cachedMeta: nextMeta })
                  }}
                >
                  <SelectTrigger className="h-7 w-24 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">自动判断</SelectItem>
                    <SelectItem value="airing">连载中</SelectItem>
                    <SelectItem value="finished">已放送完</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex gap-2">
                <Input
                  placeholder="写一条此刻的感想…（回车提交）"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && submitNote()}
                />
                <Button size="sm" onClick={submitNote} disabled={!noteDraft.trim()}>
                  记下
                </Button>
              </div>

              {displayNotes.length > 0 && (
                <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                  {displayNotes.map((n) => {
                    const isEditing = editingNoteId === n.id
                    return (
                      <div
                        key={n.id}
                        className="group flex items-start gap-2 rounded-md bg-muted/50 p-2 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs text-muted-foreground">
                            {n.episode > 0 ? `看到第 ${n.episode} 集 · ` : ''}
                            {formatNoteTime(n.createdAt)}
                          </p>
                          {isEditing ? (
                            <div className="mt-1 flex items-center gap-1.5">
                              <Input
                                className="h-7 text-sm"
                                value={editingNoteText}
                                onChange={(e) => setEditingNoteText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') saveEditNote()
                                  if (e.key === 'Escape') setEditingNoteId(null)
                                }}
                                autoFocus
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2"
                                onClick={saveEditNote}
                                disabled={!editingNoteText.trim()}
                                aria-label="保存修改"
                              >
                                <Check className="size-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2"
                                onClick={() => setEditingNoteId(null)}
                                aria-label="取消修改"
                              >
                                <X className="size-3.5" />
                              </Button>
                            </div>
                          ) : (
                            <p className="whitespace-pre-wrap break-words">{n.text}</p>
                          )}
                        </div>
                        {n.id !== 'legacy-comment' && !isEditing && (
                          <div className="flex shrink-0 items-center gap-0.5 transition-opacity focus-within:opacity-100 group-hover:opacity-100 sm:opacity-0">
                            <button
                              className="rounded p-1 text-muted-foreground/60 hover:text-foreground"
                              aria-label="编辑这条感想"
                              onClick={() => {
                                setEditingNoteId(n.id)
                                setEditingNoteText(n.text)
                              }}
                            >
                              <Pencil className="size-3.5" />
                            </button>
                            <button
                              className="rounded p-1 text-muted-foreground/60 hover:text-destructive"
                              aria-label="删除这条感想"
                              onClick={async () => {
                                if (
                                  await confirm({
                                    title: '删除这条感想？',
                                    destructive: true,
                                    confirmText: '删除',
                                  })
                                ) {
                                  removeNote(tracking.subjectId, n.id)
                                }
                              }}
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                onClick={async () => {
                  if (
                    await confirm({
                      title: `不再追《${name}》？`,
                      description: '这部番的所有记录（进度、评分、感想）将被删除。',
                      confirmText: '取消追番',
                      destructive: true,
                    })
                  ) {
                    untrack(tracking.subjectId)
                    onOpenChange(false)
                  }
                }}
              >
                <Trash2 className="size-3.5" /> 取消追番
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
