import type { Project } from '../types'

/**
 * 同名项目必须能区分：列表与移动选择器都用这个名称。
 * 只有存在重名项目时才补上短 id，正常项目仍显示干净的名字。
 */
export function projectDisplayName(project: Project, all: Project[]): string {
  const duplicated = all.some(item => item.id !== project.id && item.name === project.name)
  return duplicated ? `${project.name} · ${project.id.slice(-4)}` : project.name
}
