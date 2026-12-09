# Production deployment

A push to `main` triggers the [Deploy library](../.github/workflows/deploy.yml) workflow. It installs dependencies, validates the corpus and API, builds the frontend and SQLite catalog, packages the runtime, and attests the archive using GitHub's build provenance service.

The deployment key can invoke only the release receiver on the server. The receiver verifies the attestation against this repository, the deployment workflow, the `main` ref and the exact commit. It rejects stale releases and validates the app on a loopback staging port before switching the production service. A failed production health check restores the previous release.

## Initial server setup

The server uses the existing Node.js runtime and user systemd service. Install `receive-release.py` as an executable outside the release directories, and install a recent GitHub CLI with attestation verification support. Configure a dedicated SSH public key with a forced command pointing to the receiver and the `restrict` authorized-key option. No sudo or personal GitHub token is needed by the workflow.

Set the repository's Actions secrets:

- `INFERENCE_DEPLOY_KEY`: dedicated SSH private key
- `INFERENCE_DEPLOY_KNOWN_HOSTS`: verified server host key
- `INFERENCE_DEPLOY_HOST`: deployment SSH hostname
- `INFERENCE_DEPLOY_USER`: deployment SSH account

Keep these values outside Git. Rotate the key by replacing its authorized-key entry and the corresponding Actions secret.

## Release verification

The production [release manifest](https://inference-optimization.lxe.co/release.json) reports the deployed Git commit and catalog size. The workflow verifies that the manifest matches its commit. To retry a deployment, run the workflow manually on `main`.

The packaging script includes the API's runtime dependency closure, rather than transferring the frontend build toolchain. If the API acquires another runtime dependency, update `browser/scripts/package-deployment.mjs` accordingly.
