export type Permission = "view" | "edit" | "admin"

export interface ShareEntry {
  email: string
  permission: Permission
  addedAt: number
  addedBy: string
}

export interface ProjectShare {
  id: string
  projectId: string
  projectPath: string
  ownerId: string
  ownerEmail: string
  sharedWithUserId: string
  sharedWithEmail: string
  permission: Permission
  projectName: string
  createdAt: number
  updatedAt: number
}
