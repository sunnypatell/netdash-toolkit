"use client"

import { Component, type ReactNode } from "react"
import { RotateCcw } from "lucide-react"
import { ErrorScreen } from "@/components/error-screen"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { isChunkError } from "@/lib/chunk-reload"
import { REPO_URL } from "@/lib/site"
import type { ToolDefinition } from "@/lib/tool-registry"

interface ToolBoundaryProps {
  tool: ToolDefinition
  onCrash: () => void
  onReset: () => void
  children: ReactNode
}

// an error message can quote what was typed, so only the tool's name goes into the report's address
function reportUrl(tool: ToolDefinition): string {
  const params = new URLSearchParams({
    title: `${tool.title} stopped working`,
    body: [
      `Tool: ${tool.title} (/tools/${tool.slug}/)`,
      "",
      "What I did before it stopped:",
      "",
      'The message under "What went wrong":',
      "",
    ].join("\n"),
  })
  return `${REPO_URL}/issues/new?${params}`
}

function Recover({
  tool,
  error,
  onReset,
}: Omit<ToolBoundaryProps, "children" | "onCrash"> & { error: Error }) {
  const message = `${error.name}: ${error.message}`
  return (
    <div className="max-w-2xl space-y-5 py-2">
      <div role="alert">
        <h1 className="text-2xl font-semibold text-balance">{tool.title} stopped working</h1>
        <p className="text-muted-foreground mt-2 text-pretty">
          Something it was given, or a bug in it, made it fail. Resetting clears its inputs and
          starts it again. The rest of NetDash and your saved projects are not affected.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onReset} className="h-11 sm:h-9">
          <RotateCcw aria-hidden="true" />
          Reset this tool
        </Button>
        <Button variant="outline" asChild className="h-11 sm:h-9">
          <a href={reportUrl(tool)} target="_blank" rel="noopener noreferrer">
            Report on GitHub<span className="sr-only"> (opens in new tab)</span>
          </a>
        </Button>
      </div>
      <details className="text-sm">
        <summary className="focus-visible:ring-ring w-fit cursor-pointer rounded-sm py-1 font-medium outline-none focus-visible:ring-2">
          What went wrong
        </summary>
        <div className="bg-muted mt-2 flex items-start gap-2 rounded-md p-2 pl-3">
          <pre className="min-w-0 flex-1 py-1.5 font-mono text-xs break-words whitespace-pre-wrap">
            {message}
          </pre>
          <CopyButton value={message} label="error message" size="icon-sm" />
        </div>
        <p className="text-muted-foreground mt-2 text-pretty">
          The report opens with the tool&apos;s name only. This message can contain what you typed,
          so read it before you paste it there.
        </p>
      </details>
    </div>
  )
}

export class ToolBoundary extends Component<ToolBoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch() {
    this.props.onCrash()
  }

  render() {
    const { error } = this.state
    const { tool, onReset, children } = this.props
    if (!error) return children
    if (isChunkError(error))
      return <ErrorScreen error={error} retry={() => this.setState({ error: null })} />
    return <Recover tool={tool} error={error} onReset={onReset} />
  }
}
