# PPO with and without the supervised starting policy

Compare the same PPO training procedure with a frozen supervised prior and with a uniform initial policy over legal actions. Use the single-product, 90-day simulator, the fixed business rule, and the net-worth reward from the warm-start experiment.

## Training and selection

- Pair PPO random seeds 9173, 9187, and 9203 across the two arms. Reuse the archived warm-start run for seed 9173 and train the other five runs. Each pair uses the same trainable network architecture and initial network parameters, training and validation paths, rollout count, action masking, optimizer settings, and PPO objective. The KL penalty in each arm uses its own initial policy as the reference.
- In the warm arm, the initial scores come from the original frozen v2 supervised ensemble. PPO learns an additive adjustment. In the cold arm, the initial score of every legal action is zero and PPO learns the same kind of adjustment. The cold arm uses no supervised weights or predictions.
- Use 20 updates, 64 distinct markets per update, and four rollouts per market. All runs use training market IDs 20001–21280 and validation IDs 60001–60128. For each run, select the highest mean final net worth over the validation markets among the checkpoints with at least one update. Break ties by choosing the earlier checkpoint. The full training budget and the selection rule are common across arms.

## Final comparison

Lock the six selected checkpoints, their selection records, the supervised weights, the simulator configuration, and the source fingerprint before generating fresh test market IDs 80001–80512. Run all six fixed policies on the same 512 saved, previously unused paths. Report mean final net worth for each arm and the mean warm-minus-cold difference. Report differences for each matched training seed and use 10,000 paired bootstrap draws at seed 8801 to form a 95% interval over the matched training-seed and market axes. Report fees, calls, and unfilled units alongside net worth.

This comparison estimates the advantage of access to the learned supervised starting policy under the shared PPO procedure. The prior remains an additive score and the source of the KL reference in the warm arm. The result therefore covers this use of the prior as a whole.
