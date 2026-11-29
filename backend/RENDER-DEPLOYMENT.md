# CCU Game Database — Render deployment

This repository includes a Render Blueprint at the repository root: `render.yaml`.

## What the Blueprint creates

- **PostgreSQL:** private Render Postgres in Singapore, PostgreSQL 18, Pro-4GB compute, 300 GB initial disk, storage autoscaling enabled.
- **FastAPI:** public HTTPS API in Singapore on the Starter web-service plan, connected to PostgreSQL over Render's private network.
- **API settings:** database pool 1–10 connections; position-index depth advertised as 60 plies (30 full moves); CORS restricted to the current CCU Workers origin.

The database starts empty. The Blueprint does not import any PGN data and does not deploy the 12.3 GB source file.

## Estimated recurring price

Current listed Render rates give this estimate:

| Component | Estimate |
|---|---:|
| PostgreSQL Pro-4GB compute | USD 55/month |
| 300 GB database disk at USD 0.30/GB | USD 90/month |
| Starter API web service | USD 7/month |
| **Estimated total** | **USD 152/month** |

This is before taxes, bandwidth beyond included allowances, and any additional storage from autoscaling. Provider prices can change. Check the final price shown by Render before deploying.

## Deploying the Blueprint

1. The Render workspace and billing account should be owned and approved by the adult responsible for the project.
2. Sign in to Render and choose **New → Blueprint**.
3. Connect `CTTL365/continental-chess-union` and select the repository's `render.yaml`.
4. Review both services, the Singapore region, the 300 GB disk, and the estimated monthly charges.
5. Deploy only after the account owner approves the ongoing cost.

The PostgreSQL database is configured for private-network access only. The FastAPI service receives its internal connection string automatically through Render's Blueprint environment-variable reference.

## After provisioning

1. Run the SQL in `schema.sql` once against the new database.
2. Confirm `/health` reports `{"status":"ok","service":"ccu-game-database"}`.
3. Test game search, game retrieval, and position search with a tiny permitted test PGN before the large import.
4. To ingest from the Windows laptop, temporarily add that laptop's current public IPv4 address as a `/32` entry in the Render Postgres IP allow-list. Use the external database URL locally, keep it only in a local environment variable or ignored `.env`, and remove the temporary IP rule after the import. Never commit or paste the database URL into frontend code.
5. Import with `--position-depth 60 --opening-depth 60`. Complete PGNs and all headers are retained; positions and opening statistics stop at 60 plies.

## Dataset permission gate

Do not publish the Gigabase collection until the publisher has confirmed in writing that the complete OTB Complete file may be redistributed as part of a free, genuinely non-commercial public chess database under the stated CC BY-NC 4.0 terms. The publisher's source notes say that some large historical and independent collections have no discoverable binding upstream licence. Their inclusion should not be treated as separate proof of permission.

Required attribution should credit Michael Jansen / Lumbra's Gigabase, link the CC BY-NC 4.0 licence, and identify changes made to the source data.

## Important operational notes

- The source PGN remains on the owner's laptop; it is not stored in GitHub.
- Do not upload the PGN to GitHub.
- The importer is resumable by exact-PGN deduplication if re-run, but a restart must parse the file again from the beginning. Keep the source file unchanged throughout an import.
- Position lookup is guaranteed only for positions indexed through the first 30 full moves (60 plies). Full-game search and retrieval retain the complete PGN.
- The local development API at `127.0.0.1:8000` is separate from this hosted service.
