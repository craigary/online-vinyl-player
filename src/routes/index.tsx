import { createFileRoute } from '@tanstack/react-router'

import { CoverflowStage } from '#/components/CoverflowStage'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
  return <CoverflowStage />
}
