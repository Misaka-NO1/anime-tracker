// ===== 设置页：GitHub 同步 + 主题/外观/背景 + 本地备份恢复 + 应用更新 =====

import { useRef, useState, type ChangeEvent } from 'react'
import { CheckCircle2, CloudDownload, Download, ImagePlus, Loader2, RotateCcw, Undo2, Upload, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { testConnection, type TestResult } from '@/lib/github'
import {
  MIN_CARD_ALPHA,
  MIN_DARK_OVERLAY,
  MIN_DIALOG_ALPHA,
  MIN_OVERLAY,
  clearBackground,
  setBackgroundFromFile,
  setBackgroundOverlay,
  setCardAlpha,
  setDialogAlpha,
  setMaterialMode,
  setThemeMode,
} from '@/lib/background'
import { useBackground } from '@/hooks/useBackground'
import { useColorScheme } from '@/hooks/useColorScheme'
import { useConfirm } from '@/components/ConfirmProvider'
import { parseWatchData, useStore } from '@/store/useStore'
import { BangumiImportDialog } from '@/components/BangumiImportDialog'
import { UpdaterCard } from '@/components/UpdaterCard'
import { cn } from '@/lib/utils'

function downloadText(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function formatIsoTime(iso?: string): string {
  if (!iso) return '未知'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '未知'
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function SetupPage() {
  const {
    config, data, pending, syncing, corrupted, saveError, syncError, conflict,
    importBackup, setConfig, clearConfig, sync, resolveConflict,
    importData, undoLastImport, getRawLocalData, resetCorruptedLocal,
  } = useStore()
  const confirm = useConfirm()

  const [token, setToken] = useState(config?.githubToken ?? '')
  const [owner, setOwner] = useState(config?.owner ?? '')
  const [repo, setRepo] = useState(config?.repo ?? '')
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<TestResult | null>(null)
  const [importOpen, setImportOpen] = useState(false)

  const fileRef = useRef<HTMLInputElement>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const { image: bg, overlay, cardAlpha, dialogAlpha, material, theme } = useBackground()
  const scheme = useColorScheme()

  // 与 Layout.tsx / index.css 的实际下限对齐，做到滑杆所拖即所得
  const overlayMin = Math.round((scheme === 'dark' ? MIN_DARK_OVERLAY : MIN_OVERLAY) * 100)
  const overlayVal = Math.max(Math.round(overlay * 100), overlayMin)
  const cardMin = Math.round(MIN_CARD_ALPHA * 100)
  const cardVal = Math.max(Math.round(cardAlpha * 100), cardMin)
  const dialogMin = Math.round(MIN_DIALOG_ALPHA * 100)
  const dialogVal = Math.max(Math.round(dialogAlpha * 100), dialogMin)

  const handlePickBg = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      await setBackgroundFromFile(file)
      toast.success('背景已更新')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '设置背景失败')
    }
  }

  const filled = token.trim() && owner.trim() && repo.trim()

  const handleTest = async () => {
    if (!filled) return
    setTesting(true)
    setResult(null)
    const next = { githubToken: token.trim(), owner: owner.trim(), repo: repo.trim() }
    const res = await testConnection(next)
    setTesting(false)
    if (res.ok && !setConfig(next)) {
      setResult({ ok: false, message: '无法将 GitHub 配置写入本机。' })
      return
    }
    setResult(res)
  }

  const handleClear = async () => {
    if (!await confirm({
      title: '停用 GitHub 同步？',
      description: '将移除这台设备的 GitHub 连接配置。本地追番记录和仓库里的记录都会保留。',
      confirmText: '停用同步',
    })) return

    if (!clearConfig()) {
      toast.error('无法移除本机的 GitHub 配置。')
      return
    }
    setToken('')
    setOwner('')
    setRepo('')
    setResult(null)
  }

  const handleConflict = async (keep: 'local' | 'remote') => {
    if (!conflict) return
    const keepLocal = keep === 'local'
    if (await confirm({
      title: keepLocal ? '以本机记录为准？' : '以 GitHub 记录为准？',
      description: keepLocal
        ? '将用本机的完整追番记录覆盖 GitHub 上的版本。旧版仍可在仓库提交历史中查看。'
        : '将用 GitHub 的完整追番记录替换本机记录。本机未同步的修改会丢失。',
      confirmText: keepLocal ? '覆盖 GitHub 记录' : '替换本机记录',
      destructive: true,
    })) resolveConflict(keep, conflict)
  }

  const handleExport = () => {
    const stamp = new Date().toISOString().slice(0, 10)
    downloadText(`anime-tracker-backup-${stamp}.json`, JSON.stringify(data, null, 2))
    toast.success('已导出本机追番备份')
  }

  const handleImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const parsed = parseWatchData(JSON.parse(await file.text()))
      const ok = await confirm({
        title: '导入追番备份？',
        description: `将导入 ${parsed.tracking.length} 部追番和 ${parsed.backlog.length} 部补旧番，并替换当前本机记录。`,
        confirmText: '确认导入',
        destructive: true,
      })
      if (!ok) return
      if (importData(parsed)) {
        toast.success(`已导入 ${parsed.tracking.length} 部追番和 ${parsed.backlog.length} 部补旧番`)
      } else {
        toast.error('导入失败，请检查本机存储空间')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '无法解析所选 JSON 文件')
    }
  }

  const handleExportRaw = () => {
    const raw = getRawLocalData()
    if (!raw) {
      toast.error('未找到原始存储内容')
      return
    }
    downloadText('anime-tracker-corrupted-raw.txt', raw, 'text/plain;charset=utf-8')
    toast.success('已导出原始存储内容')
  }

  const handleResetCorrupted = async () => {
    if (!await confirm({
      title: '重置损坏的本机记录？',
      description: '将清空当前损坏的本机追番数据以恢复正常使用。建议先点击「导出原始数据」留档。',
      confirmText: '确认重置',
      destructive: true,
    })) return
    if (resetCorruptedLocal()) {
      toast.success('已重置本机记录，现在可以正常使用')
    } else {
      toast.error('重置失败，请检查本机存储权限')
    }
  }

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>GitHub 同步（可选）</CardTitle>
          <CardDescription>
            追番记录会自动保存在本机。连接自己的 GitHub 私有仓库后，可在设备之间同步。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {config && (
            <p className="text-xs text-muted-foreground">
              {config.owner}/{config.repo} · {syncing ? '同步中' : pending ? '有本机修改待同步' : '已启用同步'}
            </p>
          )}
          <div className="space-y-2">
            <Label htmlFor="token">GitHub Token（fine-grained PAT）</Label>
            <Input
              id="token"
              type="password"
              placeholder="github_pat_…"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="owner">GitHub 用户名</Label>
            <Input
              id="owner"
              placeholder="your-username"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="repo">数据仓库名（建议设为 Private）</Label>
            <Input
              id="repo"
              placeholder="anime-tracker-data"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
            />
          </div>

          {result && (
            <div
              className={`flex items-start gap-2 rounded-md p-3 text-sm ${
                result.ok
                  ? 'bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300'
                  : 'bg-destructive/10 text-destructive'
              }`}
            >
              {result.ok ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 size-4 shrink-0" />
              )}
              {result.message}
            </div>
          )}

          {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
          {syncError && (
            <p role="alert" className="text-sm text-destructive">GitHub 同步失败：{syncError}</p>
          )}
          {conflict && (
            <div className="space-y-3 rounded-md border p-3 text-sm" role="status">
              <p>
                {conflict.sha === null
                  ? 'GitHub 上的记录文件已无法读取。请确认仓库状态后选择要保留的记录。'
                  : '本机和 GitHub 的记录不同，请对比后选择一份作为同步版本：'}
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded bg-muted/50 p-2">
                  <p className="font-medium">本机记录</p>
                  <p className="mt-1 text-muted-foreground">
                    追番 {data.tracking.length} 部 · 旧番 {data.backlog.length} 部
                  </p>
                  <p className="text-muted-foreground">更新：{formatIsoTime(data.updatedAt)}</p>
                </div>
                <div className="rounded bg-muted/50 p-2">
                  <p className="font-medium">GitHub 记录</p>
                  {conflict.sha === null ? (
                    <p className="mt-1 text-muted-foreground">文件不存在（空记录）</p>
                  ) : (
                    <>
                      <p className="mt-1 text-muted-foreground">
                        追番 {conflict.data.tracking.length} 部 · 旧番 {conflict.data.backlog.length} 部
                      </p>
                      <p className="text-muted-foreground">
                        更新：{formatIsoTime(conflict.data.updatedAt)}
                      </p>
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void handleConflict('local')}>
                  保留本机记录
                </Button>
                <Button size="sm" variant="outline" onClick={() => void handleConflict('remote')}>
                  {conflict.sha === null ? '使用空记录' : '保留 GitHub 记录'}
                </Button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={handleTest} disabled={!filled || testing || syncing} className="flex-1">
              {testing && <Loader2 className="size-4 animate-spin" />}
              测试连接并保存
            </Button>
            {config && (
              <>
                <Button variant="outline" onClick={() => void sync()} disabled={syncing || testing || !!conflict}>
                  立即同步
                </Button>
                <Button variant="ghost" onClick={handleClear} disabled={testing}>
                  停用同步
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">主题与外观</CardTitle>
          <CardDescription>
            可手动固定浅色/深色模式以搭配自定义壁纸；玻璃模式透出背景图，纯净模式为素净实底。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>主题配色</Label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { mode: 'system', title: '跟随系统' },
                  { mode: 'light', title: '浅色' },
                  { mode: 'dark', title: '深色' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.mode}
                  onClick={() => setThemeMode(opt.mode)}
                  className={cn(
                    'rounded-lg border px-3 py-2 text-center text-sm font-medium transition-colors',
                    theme === opt.mode
                      ? 'border-transparent ring-2 ring-primary'
                      : 'hover:bg-accent/50',
                  )}
                >
                  {opt.title}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label>界面材质</Label>
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  { mode: 'glass', title: '玻璃模式', desc: '背景图与磨砂质感' },
                  { mode: 'pure', title: '纯净模式', desc: '素净实底，聚焦内容' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.mode}
                  onClick={() => setMaterialMode(opt.mode)}
                  className={cn(
                    'rounded-lg border p-3 text-left transition-colors',
                    material === opt.mode
                      ? 'border-transparent ring-2 ring-primary'
                      : 'hover:bg-accent/50',
                  )}
                >
                  <p className="text-sm font-medium">{opt.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">自定义背景</CardTitle>
          <CardDescription>
            选一张本地图片作为应用背景，会自动叠加磨砂遮罩保证文字清晰。图片压缩后仅保存在本机，不会上传。
          </CardDescription>
          {material === 'pure' && (
            <p className="text-xs text-muted-foreground">
              当前为纯净模式，背景图暂不显示；切回玻璃模式后以下设置生效。
            </p>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {bg && (
            <img
              src={bg}
              alt="当前背景预览"
              className="h-32 w-full rounded-md border object-cover"
            />
          )}
          {bg && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <Label>遮罩浓度</Label>
                <span className="text-muted-foreground">{overlayVal}% / {overlayMin}–90%</span>
              </div>
              <Slider
                value={[overlayVal]}
                min={overlayMin}
                max={90}
                step={5}
                onValueChange={([v]) => setBackgroundOverlay(v / 100)}
              />
              <p className="text-xs text-muted-foreground">
                越低背景图越清晰，越高文字越清楚。拖动即生效。
              </p>
            </div>
          )}

          <div className="space-y-2 border-t pt-3">
            <div className="flex items-center justify-between text-sm">
              <Label>卡片不透明度</Label>
              <span className="text-muted-foreground">{cardVal}% / {cardMin}–95%</span>
            </div>
            <Slider
              value={[cardVal]}
              min={cardMin}
              max={95}
              step={1}
              onValueChange={([v]) => setCardAlpha(v / 100)}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <Label>弹窗不透明度</Label>
              <span className="text-muted-foreground">{dialogVal}% / {dialogMin}–95%</span>
            </div>
            <Slider
              value={[dialogVal]}
              min={dialogMin}
              max={95}
              step={5}
              onValueChange={([v]) => setDialogAlpha(v / 100)}
            />
            <p className="text-xs text-muted-foreground">
              不透明度越低越透，玻璃感越强；太低可能影响阅读。
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <ImagePlus className="size-4" />
              {bg ? '更换图片' : '选择图片'}
            </Button>
            {bg && (
              <Button
                variant="ghost"
                className="text-destructive"
                onClick={() => {
                  clearBackground()
                  toast.success('已恢复默认背景')
                }}
              >
                恢复默认
              </Button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handlePickBg}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">本地数据备份与恢复</CardTitle>
          <CardDescription>
            当前本机共有 {data.tracking.length} 部追番、{data.backlog.length} 部补旧番。可导出为与 GitHub 仓库一致的 JSON 文件用于备份或跨环境迁移。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)} disabled={corrupted}>
              <CloudDownload className="size-4" />
              从 Bangumi 导入
            </Button>
            {importBackup && (
              <Button
                variant="outline"
                onClick={() => {
                  if (undoLastImport()) toast.success('已撤销上次 Bangumi 导入')
                }}
              >
                <Undo2 className="size-4" />
                撤销上次导入
              </Button>
            )}
            <Button variant="outline" onClick={handleExport} disabled={corrupted}>
              <Download className="size-4" />
              导出 JSON 备份
            </Button>
            <Button variant="outline" onClick={() => importRef.current?.click()}>
              <Upload className="size-4" />
              导入 JSON 备份
            </Button>
          </div>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={handleImport}
          />
          {corrupted && (
            <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
              <p className="text-destructive">
                检测到本机追番数据已损坏，当前已暂停写入以防覆盖。可先导出原始内容备份，再重置恢复正常使用。
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={handleExportRaw}>
                  <Download className="size-3.5" />
                  导出原始数据
                </Button>
                <Button size="sm" variant="destructive" onClick={handleResetCorrupted}>
                  <RotateCcw className="size-3.5" />
                  重置本机记录
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <UpdaterCard />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">如何创建最小权限 Token</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>1. GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token</p>
          <p>2. Repository access 选择 Only select repositories，勾选你的数据仓库</p>
          <p>3. Permissions → Repository permissions → Contents 设为 Read and write（其余保持无权限）</p>
          <p>4. 生成后复制 Token 粘贴到上方（Token 只显示一次）</p>
          <p className="text-destructive/80">⚠️ 数据仓库请务必设为 Private；Token 泄露时可在同一页面随时吊销。</p>
        </CardContent>
      </Card>
      <BangumiImportDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  )
}
