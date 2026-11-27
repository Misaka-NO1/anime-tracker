import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, Home, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary] 未捕获的渲染异常:', error, info.componentStack)
  }

  handleReload = () => {
    window.location.reload()
  }

  handleGoHome = () => {
    window.location.hash = '#/season'
    this.setState({ hasError: false, error: null })
  }

  render() {
    if (!this.state.hasError) return this.props.children

    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
        <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6 shadow-sm">
          <div className="flex items-center gap-2.5 text-destructive">
            <AlertTriangle className="size-5 shrink-0" />
            <h1 className="text-base font-semibold">页面遇到了一点小问题</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            你的追番记录仍安全保存在本机，不会丢失。可以尝试刷新页面或返回首页恢复使用。
          </p>
          {this.state.error?.message && (
            <pre className="max-h-32 overflow-auto rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
              {this.state.error.message}
            </pre>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" onClick={this.handleReload}>
              <RotateCw className="size-3.5" />
              刷新页面
            </Button>
            <Button size="sm" variant="outline" onClick={this.handleGoHome}>
              <Home className="size-3.5" />
              返回首页
            </Button>
          </div>
        </div>
      </div>
    )
  }
}
