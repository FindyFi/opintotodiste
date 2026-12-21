---
name: release
description: Cut a release, wait for green CI, build the image, open the deploy PR, and give the manual apply commands
disable-model-invocation: true
---

# Release skill

1. Check that CHANGELOG has an entry for the new version, and bump versions in all package files.
2. Run the full test suite and the secret scan. Stop on any failure.
3. Commit (-m), tag vX.Y.Z, push the commit and tag.
4. Run `gh run list --commit $(git rev-parse HEAD)` and `gh run watch` until EVERY run, including CodeQL, has succeeded. Don't continue while any run is queued or in progress.
5. Only then dispatch the image build workflow and wait for it to finish.
6. Open the deploy PR. Edit files with the Edit tool, not sed.
7. After I merge, check that the dev site serves the new version.
8. Merging applies only development, and only the changes CI can make (see the stack's `deploy.md` in aws-environment). For every other apply, prod always, give me the commands to run myself. Don't run them yourself. Fill in the checkout path, the environment's SSO profile, the stack and the environment. List the stacks in apply order: oid4vci-issuer before opintotodiste when both changed. For one stack:

   ```bash
   cd <aws-environment checkout>
   git switch main && git pull
   export AWS_PROFILE=<the environment's SSO profile>
   aws sso login
   cd tf/applications/<stack>
   tofu init -reconfigure -backend-config=<env>-backend.tfvars
   tofu plan -var-file=<env>-values.tfvars
   tofu apply -var-file=<env>-values.tfvars
   ```

   `-reconfigure` is needed because the stack directory switches between environment backends; without it, `init` offers to migrate state. Tell me what the plan should show (for an image bump: a new task definition revision with the new image, and the service updated to it) and to stop if it shows anything else. After I've applied, check the environment's site the same way as in step 7.
