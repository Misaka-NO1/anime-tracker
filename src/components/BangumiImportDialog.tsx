// ===== 从 Bangumi 用户名一键导入追番记录弹窗 =====

import { useRef, useState } from 'react'
import { Check, CloudDownload, Loader2, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import {
  BGM_IMPORT_OPTIONS,
  fetchUserAnimeCollections,
  type BgmCollectionType,
  type ImportProgress,
} from '@/lib/bangumiImport'
import { useStore } from '@/store/useStore'
import { STATUS_LABEL } from '@/types'
import { cn } from '@/lib/utils'

interface BangumiImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const DEFAULT_TYPES: BgmCollectionType[] = [3, 1, 2] // 在看、想看、看过

export function BangumiImportDialog({ open, onOpenChange }: BangumiImportDialogProps) {
  const { mergeTrackingItems, importBackup, undoLastImport } = useStore()
  const [username, setUsername] = useState('')
  const [selectedTypes, setSelectedTypes] = useState<BgmCollectionType[]>(DEFAULT_TYPES)
  const [mode, setMode] = useState<'skip' | 'overwrite'>('skip')
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const toggleType = (type: BgmCollectionType) => {
    setSelectedTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type],
    )
  }

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      if (loading) abortRef.current?.abort()
      setError(null)
      setProgress(null)
    }
    onOpenChange(nextOpen)
  }

  const handleImport = async () => {
    if (!username.trim() || selectedTypes.length === 0 || loading) return
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)
    setProgress(null)

    try {
      const { username: resolvedName, items } = await fetchUserAnimeCollections(
        username,
        selectedTypes,
        {
          signal: controller.signal,
          onProgress: (p) => setProgress(p),
        },
      )

      if (items.length === 0) {
        setError(`未在用户「${resolvedName}」的公开动画收藏中找到所选状态的记录。`)
        return
      }

      const { added, updated, skipped } = mergeTrackingItems(items, mode)
      const parts: string[] = []
      if (added > 0) parts.push(`新增 ${added} 部`)
      if (updated > 0) parts.push(`更新 ${updated} 部`)
      if (skipped > 0) parts.push(`跳过已有 ${skipped} 部`)
      toast.success(`已从 Bangumi 导入完成：${parts.join('，') || '无变更'}`, {
        duration: 10000,
        action: {
          label: '撤销导入',
          onClick: () => {
            if (undoLastImport()) toast.success('已撤销上次 Bangumi 导入')
          },
        },
      })
      onOpenChange(false)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        toast.info('已取消导入')
      } else {
        setError(err instanceof Error ? err.message : '导入失败，请稍后重试')
      }
    } finally {
      abortRef.current = null
      setLoading(false)
    }
  }

  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.loaded / progress.total) * 100))
      : 0

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-md">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <CloudDownload className="size-4 text-primary" />
            从 Bangumi 一键导入
          </DialogTitle>
          <DialogDescription>
            输入你的 Bangumi 用户名、UID 或个人主页链接，即可拉取公开的动画收藏记录与进度。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden py-1">
          {importBackup && (
            <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/50 px-3 py-2 text-xs">
              <span className="text-muted-foreground">
                已保留上次导入前快照（原 {importBackup.count} 部追番）
              </span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 shrink-0 px-2 text-xs"
                disabled={loading}
                onClick={() => {
                  if (undoLastImport()) {
                    toast.success('已撤销上次 Bangumi 导入')
                    onOpenChange(false)
                  }
                }}
              >
                <Undo2 className="size-3.5" />
                撤销上次导入
              </Button>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="bgm-username">Bangumi 用户名 / UID / 主页链接</Label>
            <Input
              id="bgm-username"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value)
                if (error) setError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleImport()
              }}
              placeholder="例如：sai 或 https://bgm.tv/user/sai"
              disabled={loading}
            />
            <p className="text-xs text-muted-foreground">
              仅读取公开收藏（私密收藏受 Bangumi 权限限制无法读取），不会修改你在 Bangumi 上的数据。
            </p>
          </div>

          <div className="space-y-2">
            <Label>要导入的收藏状态</Label>
            <div className="grid grid-cols-2 gap-2">
              {BGM_IMPORT_OPTIONS.map((opt) => {
                const active = selectedTypes.includes(opt.type)
                return (
                  <button
                    key={opt.type}
                    type="button"
                    disabled={loading}
                    onClick={() => toggleType(opt.type)}
                    className={cn(
                      'flex items-center justify-between rounded-lg border px-3 py-2 text-sm transition-colors',
                      active
                        ? 'border-primary bg-primary/10 font-medium text-foreground'
                        : 'text-muted-foreground hover:bg-accent/50',
                    )}
                  >
                    <span>{opt.label}</span>
                    {active && <Check className="size-4 text-primary" />}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label>遇到本机已有的番剧时</Label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => setMode('skip')}
                className={cn(
                  'rounded-lg border p-2.5 text-left transition-colors',
                  mode === 'skip'
                    ? 'border-primary bg-primary/10'
                    : 'hover:bg-accent/50',
                )}
              >
                <p className="text-xs font-medium">保留本机（推荐）</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  跳过已有番剧，只补充新记录
                </p>
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => setMode('overwrite')}
                className={cn(
                  'rounded-lg border p-2.5 text-left transition-colors',
                  mode === 'overwrite'
                    ? 'border-primary bg-primary/10'
                    : 'hover:bg-accent/50',
                )}
              >
                <p className="text-xs font-medium">同步覆盖进度</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  更新状态与集数，保留本地日记
                </p>
              </button>
            </div>
          </div>

          {loading && (
            <div className="space-y-1.5 rounded-md border bg-muted/40 p-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                  {progress
                    ? `正在拉取「${STATUS_LABEL[progress.currentStatus]}」…`
                    : '正在连接 Bangumi…'}
                </span>
                {progress && (
                  <span>
                    {progress.loaded} / {progress.total}
                  </span>
                )}
              </div>
              <Progress value={progress ? percent : 15} className="h-1.5" />
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 p-3 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => handleClose(false)}>
            {loading ? '取消导入' : '关闭'}
          </Button>
          <Button
            onClick={() => void handleImport()}
            disabled={loading || !username.trim() || selectedTypes.length === 0}
          >
            {loading && <Loader2 className="size-4 animate-spin" />}
            开始导入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
