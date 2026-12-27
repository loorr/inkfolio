---
title: Mermaid 图表样例
---

# Mermaid 图表样例

用 `mermaid` 标记的代码块会画成图。阅读页和 PDF 用同一套绘制代码，PDF 里是矢量图，文字可以选中和搜索。

## 流程图

一次连接请求要先过鉴权，再过限流，最后才分配到推送节点：

```mermaid
flowchart TD
  A[客户端发起连接] --> B{签名是否有效?}
  B -->|否| X[返回 401]
  B -->|是| C{令牌桶还有余量?}
  C -->|没有| Y[返回 429<br/>附上等待时间]
  C -->|有| D[(查找空闲节点)]
  subgraph 推送集群
    D --> E[节点 1]
    D --> F[节点 2]
  end
  E --> G((建立))
  F --> G
```

## 时序图

```mermaid
sequenceDiagram
  autonumber
  participant C as 客户端
  participant G as 网关
  participant S as 推送服务
  C->>+G: 升级为 WebSocket
  G->>S: 订阅行情
  S-->>G: 快照
  G-->>-C: 101 Switching Protocols
  loop 每 30 秒
    G->>C: ping
    C-->>G: pong
  end
  Note over G,S: 断线后按序号补发
```

## 状态图与类图

状态图说明一个连接的生命周期：

```mermaid
stateDiagram-v2
  [*] --> 连接中
  连接中 --> 已就绪 : 握手完成
  已就绪 --> 重连中 : 心跳超时
  重连中 --> 已就绪 : 恢复成功
  重连中 --> [*] : 超过 5 次
```

类图里的接口和可见性标记也能识别：

```mermaid
classDiagram
  class Codec {
    <<interface>>
    +encode(msg) bytes
    +decode(bytes) Message
  }
  class BinaryCodec {
    -buffer: BytesMut
    +encode(msg) bytes
  }
  class Session {
    +id: u64
    +send(msg)
  }
  Codec <|.. BinaryCodec
  Session "1" --> "1" Codec : 使用
```

## 计划与占比

```mermaid
gantt
  title 协议升级计划
  dateFormat YYYY-MM-DD
  section 设计
    协议草案 :done, a1, 2026-01-05, 10d
    评审 :active, a2, after a1, 5d
  section 开发
    编解码 :a3, after a2, 14d
    灰度发布 :a4, after a3, 10d
```

```mermaid
pie title 带宽占用
  "深度更新" : 62
  "逐笔成交" : 27
  "心跳与控制" : 11
```

## 数据关系

```mermaid
erDiagram
  USER ||--o{ SESSION : 建立
  SESSION ||--|{ SUBSCRIPTION : 包含
  USER {
    int id PK
    string 昵称
  }
  SESSION {
    int id PK
    datetime 开始时间
  }
```

## 画不出来的时候

语法有误时，阅读页会指出错在哪一行，PDF 里保留源码，不会丢内容：

```mermaid
flowchart LR
  A[没有闭合 --> B
```

普通代码块不受影响：

```js
const chart = 'flowchart LR; A --> B'
```
