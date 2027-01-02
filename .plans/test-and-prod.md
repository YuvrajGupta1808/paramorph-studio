# Test and prod on Google Cloud

- Issue: none
- Status: Active. A plan only, nothing exists at Google yet
- Started: 2027-01-01

Paramorph gets two environments at Google: `test` for trying things and `prod` for other people. The plan is in [paramorph-infra](https://github.com/YuvrajGupta1808/paramorph-infra/tree/develop/.plans/test-and-prod), and this page only points there. The links go to `develop` and work once the pull request with each plan is merged.

| Question | File |
| --- | --- |
| What runs where, the two steps, and the pull requests in order | [README](https://github.com/YuvrajGupta1808/paramorph-infra/blob/develop/.plans/test-and-prod/README.md) |
| The products at Google and who may do what | [Google Cloud Platform setup](https://github.com/YuvrajGupta1808/paramorph-infra/blob/develop/.plans/test-and-prod/google-cloud-platform-setup.md) |
| How a merge gets online, the approval, and the way back | [Releases](https://github.com/YuvrajGupta1808/paramorph-infra/blob/develop/.plans/test-and-prod/releases.md) |
| Settings, secrets and the AI address | [Settings and AI](https://github.com/YuvrajGupta1808/paramorph-infra/blob/develop/.plans/test-and-prod/settings-and-ai.md) |
| Cost for a month, warnings, and the switch-off | [Costs and limits](https://github.com/YuvrajGupta1808/paramorph-infra/blob/develop/.plans/test-and-prod/costs-and-limits.md) |
| What only the owner can do | [Owner's tasks](https://github.com/YuvrajGupta1808/paramorph-infra/blob/develop/.plans/test-and-prod/owner-tasks.md) |

Three things change in this repo: the Terraform job in the shared CI, the GitHub environments in `configure-github.sh`, and one more step in the [weekly sync](../standards/README.md#weekly-sync). Login, credits and the screens stay in the [sign-in plan](https://github.com/YuvrajGupta1808/paramorph-studio/tree/develop/.plans/sign-in-and-credits).
