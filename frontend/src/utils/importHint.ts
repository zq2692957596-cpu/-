/** 导入成功引导提示的用户偏好：勾选「不再提示」后写入本地，可在个人资料页重置。 */
const HINT_KEY = 'k04-import-hint-disabled'

export const importHintDisabled = () => localStorage.getItem(HINT_KEY) === '1'

export const setImportHintDisabled = (disabled: boolean) => {
  if (disabled) localStorage.setItem(HINT_KEY, '1')
  else localStorage.removeItem(HINT_KEY)
}
