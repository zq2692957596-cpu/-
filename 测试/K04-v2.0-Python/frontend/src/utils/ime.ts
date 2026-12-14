/** 输入法选词时的回车不是提交：组词期间的 Enter（含部分浏览器的 keyCode 229）应交给输入法处理。 */
export function isImeEnter(event: { nativeEvent: Event; keyCode: number }): boolean {
  const native = event.nativeEvent as KeyboardEvent
  return native.isComposing || event.keyCode === 229
}
