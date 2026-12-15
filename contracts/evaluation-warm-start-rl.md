# Reinforcement learning after supervised training

This follow-up asks whether additional reinforcement learning improves the frozen v2 supervised policy. Both arms act in the same 90-day one-product simulator with the same replenishment rule, fees, prices, and observations. Their primary outcome is final net worth.

## Training and selection

- Use the selected v2 paired-advantage ensemble as the teacher and the unchanged control. Verify the teacher weights against their recorded hash. Initialize the trainable policy residual to zero and compare the initial greedy decisions with the teacher, including decisions after a signal arrives.
- Train with proximal policy optimization (PPO) from stochastic, legally masked rollouts in the retail simulator. Use actual net-worth changes and undiscounted returns. Preserve the zero-update checkpoint as a development check.
- Warm-start training is restricted to market IDs 20001–24096. Use IDs 60001–60128 for checkpoint or run selection. Compare the updated checkpoints on those 128 validation markets by mean final net worth. Compare the best checkpoint with at least one update against the teacher in the final evaluation.

## Final comparison

Lock the teacher files, selected learner checkpoint and training record, reference environment, and source content before generating test market IDs 70001–70512. Reserve this entire set for the final test. Run both deterministic policies on each identical saved market path.

Report the mean paired net-worth difference in dollars, the fraction of markets where the learner earns more, and secondary outcomes for tool fees, tool calls, and unfilled units. Use 10,000 paired market bootstrap resamples with seed 8801 for a 95% interval. An interval above zero supports an increase in final net worth for the frozen policy pair in this simulator. An interval spanning zero leaves the direction inconclusive. The interval measures market-to-market variation for the frozen policies.
