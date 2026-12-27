# 自检样张

这一段中文里有 **加粗**、*楷体强调*、`inline code` 和公式 $E = mc^2$，以及金额 $5 和 $10。

## 公式

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi} \tag{1}
$$

\[
\begin{pmatrix} a & b \\ c & d \end{pmatrix}^{-1} = \frac{1}{ad-bc}\begin{pmatrix} d & -b \\ -c & a \end{pmatrix}
\]

行内 \(\alpha + \beta\)。

## 表格与代码

| 项目 | 数量 |
|:--|--:|
| 甲 | 12 |
| 乙 | 345 |

```rust
fn main() {
    println!("你好，世界"); // 注释
}
```

## English

The quick brown fox "jumps" over the lazy dog. Footnotes work too.[^1]

- [x] 完成
- [ ] 待办

[^1]: 脚注内容。

## 图表

```mermaid
flowchart LR
  A[打开文档] --> B{有图表?}
  B -->|有| C[绘制矢量图]
  B -->|没有| D[直接排版]
```
