import { useCallback, useEffect, useState } from 'react'
import { api } from '../services/api'
import type { Project } from '../types'

/**
 * 项目列表的共享状态。
 * 「项目」「最近」两块以及对话菜单里的移动选择器都读同一份数据，
 * 新建、删除或改名后刷新一次，所有入口同时更新。
 */

let cache: Project[] | null = null
let loading: Promise<Project[]> | null = null
const listeners = new Set<() => void>()

const emit = () => { listeners.forEach(listener => listener()) }

/** 重新拉取项目列表。 */
export function reloadProjects(): Promise<Project[]> {
  if (loading) return loading
  loading = api.projects()
    .then(result => {
      cache = result.items || []
      return cache
    })
    .catch(() => {
      // 读取失败时保留上次的数据，不让导航区整体塌掉
      cache = cache || []
      return cache
    })
    .finally(() => { loading = null; emit() })
  return loading
}

/** 在组件里读取项目列表，并拿到刷新函数。 */
export function useProjects(): { projects: Project[]; refresh: () => Promise<Project[]> } {
  const [projects, setProjects] = useState<Project[]>(() => cache || [])
  useEffect(() => {
    const listener = () => setProjects(cache || [])
    listeners.add(listener)
    if (!cache) void reloadProjects()
    return () => { listeners.delete(listener) }
  }, [])
  const refresh = useCallback(() => reloadProjects(), [])
  return { projects, refresh }
}
