/** 单元测试按中文界面运行，与开发机器的语言无关。 */
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'zh-CN', userAgent: '' } })
