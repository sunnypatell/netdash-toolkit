import type { Metadata } from "next"
import { ProjectManager } from "@/components/project-manager"
import { pageMetadata } from "@/lib/site"

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Projects",
    description:
      "Subnets, scans and lookups you saved from the tools, kept as they were, with your notes.",
    path: "/projects/",
  }),
  // everyone sees their own saved work here, so there is nothing to index
  robots: { index: false, follow: true },
}

export default function ProjectsPage() {
  return <ProjectManager />
}
