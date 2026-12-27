---
title: Sequential Persuasion with Costly Attention
author: A. Author and B. Author
date: December 2026
---

## Abstract

We study a sender who discloses information over time to a receiver whose attention is costly. When attention costs are convex, the optimal policy releases information gradually, front-loading the signals that most reduce the receiver's posterior variance. The model delivers closed-form comparative statics and explains why expert reports often begin with their least surprising findings.

## 1. Introduction

Information is rarely delivered all at once. Analysts publish notes, regulators issue guidance in stages, and authors arrange chapters so that readers continue past the first page. A common thread runs through these examples: the audience may stop paying attention at any moment, and the sender knows it.

The classic persuasion framework of Kamenica and Gentzkow (2011) abstracts from this friction. The receiver observes the realized signal for free, so timing is irrelevant. We reintroduce timing through a flow cost of attention and ask three questions:

1. Does the sender benefit from splitting a signal into parts?
2. If so, which part should come first?
3. How does the answer change when the receiver is *uncertain* about the sender's motives?

Our main result is that gradual disclosure is optimal whenever the marginal cost of attention is strictly increasing. The intuition is straightforward---a convex cost makes long stretches of attention disproportionately expensive, so the sender prefers to "pay" the receiver in small, early installments of certainty.[^1]

[^1]: The argument is reminiscent of consumption smoothing, with posterior precision taking the place of wealth. See also the discussion of incentive-compatible experimentation in Section 3.

## 2. Model

Time is continuous, $t \in [0, \infty)$. The state is $\theta \sim \mathcal{N}(\mu_0, \sigma_0^2)$. At each instant the sender chooses a precision $\lambda_t \in [0, \bar\lambda]$, and the receiver observes

$$
dY_t = \theta\,dt + \frac{1}{\sqrt{\lambda_t}}\,dW_t ,
$$

where $W$ is a standard Brownian motion. The receiver's posterior variance evolves deterministically according to

$$
\frac{d}{dt}\left(\frac{1}{\sigma_t^2}\right) = \lambda_t
\qquad\Longrightarrow\qquad
\sigma_t^2 = \frac{\sigma_0^2}{1 + \sigma_0^2 \int_0^t \lambda_s\,ds}. \tag{1}
$$

Attention costs $c(\lambda)$ per unit of time, with $c(0)=0$, $c' > 0$ and $c'' > 0$. The receiver stops at the first time $\tau$ at which the value of further information no longer exceeds its cost.

### 2.1 The receiver's problem

Given a disclosure path, the receiver solves

$$
V(\sigma^2) = \sup_{\tau \ge 0}\; \mathbb{E}\left[ -\sigma_\tau^2 - \int_0^\tau c(\lambda_s)\,ds \right].
$$

> **Proposition 1.** *Suppose $c$ is strictly convex and twice continuously differentiable. Then the sender-optimal path $\lambda^*$ is strictly decreasing on $[0,\tau^*)$, and the receiver's continuation value is zero at every $t \le \tau^*$.*

The proof proceeds by a standard perturbation argument. Fix an interval on which $\lambda^*$ is increasing and swap an infinitesimal amount of precision from the end of the interval to its beginning; convexity of $c$ implies that the receiver's participation constraint is relaxed, a contradiction.

## 3. Comparative statics

Table 1 summarizes how the optimal stopping time and total precision respond to the primitives of the model.

| Parameter | Effect on $\tau^*$ | Effect on total precision | Interpretation |
|:----------|:------------------:|:-------------------------:|:---------------|
| Prior variance $\sigma_0^2$ | $+$ | $+$ | Greater initial uncertainty raises the value of attention |
| Cost convexity $c''$ | $+$ | $-$ | Smoothing motive lengthens disclosure but lowers its intensity |
| Precision cap $\bar\lambda$ | $-$ | $0$ | The constraint binds only at the outset |
| Discount rate $r$ | $-$ | $-$ | Impatience shortens the horizon |

### 3.1 Implementation

The optimal path has a simple recursive characterization, which makes it straightforward to compute numerically:

```python
import numpy as np

def optimal_path(sigma0: float, kappa: float, dt: float = 1e-3) -> np.ndarray:
    """Integrate the sender's Euler equation until participation binds."""
    precision, path = 1.0 / sigma0**2, []
    while True:
        lam = (1.0 / (kappa * precision**2)) ** 0.5   # FOC for c(x) = kappa x^2 / 2
        if lam < 1e-4:
            return np.asarray(path)
        path.append(lam)
        precision += lam * dt
```

## 4. Conclusion

Gradual disclosure need not reflect strategic obfuscation. When attention is scarce, dividing a message into carefully ordered pieces can make both parties better off. An open question---one that we leave for future research---is whether competition among senders accelerates or delays the release of information.

## References

- Kamenica, E. and Gentzkow, M. (2011). Bayesian Persuasion. *American Economic Review*, 101(6), 2590–2615. <https://doi.org/10.1257/aer.101.6.2590>
- Knuth, D. E. and Plass, M. F. (1981). Breaking paragraphs into lines. *Software: Practice and Experience*, 11(11), 1119–1184.
