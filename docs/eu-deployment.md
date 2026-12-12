# Deploying Sourcewise in the EU

This guide sets up Sourcewise so that documents, questions, answers and the audit trail stay in the EU, including the calls to Claude. It takes about an hour on a fresh server.

> This is technical guidance, not legal advice. Have your data protection officer review the setup, the data processing agreements (DPAs, in German *AVV*) and your records of processing.

## What runs where

| Part | What it holds | EU option used here |
| --- | --- | --- |
| Sourcewise server (Docker) | Documents, search index, review drafts, audit log | A VM at Hetzner (Falkenstein, Nuremberg or Helsinki), OVHcloud (Gravelines, Frankfurt) or IONOS (Germany) |
| Claude | Receives the question and the top few passages per request | **Amazon Bedrock** in `eu-central-1` (Frankfurt) with the EU inference profile, **or** **Google Vertex AI** with the `eu` multi-region endpoint |
| Embeddings (optional) | Every document chunk and question | Not used. Voyage is not pinned to the EU, and keyword search already finds the right passage in the top 3 for 100 % of the sample questions |
| Backups | Encrypted copies of the state volume | EU object storage (Hetzner Object Storage, OVHcloud Object Storage) |

Setting `DATA_RESIDENCY=eu` makes the server check this itself. It refuses to start if it is configured to use the Claude API directly (no EU-only option there today), a `global` Bedrock profile or Vertex endpoint, a region outside the EU, or Voyage embeddings.

You can also run with no model at all (`ANSWER_MODE=extractive`). In that mode nothing leaves your server.

## 1. Choose the Claude provider

### Option A: Amazon Bedrock, Frankfurt

1. In the AWS console, switch to **Europe (Frankfurt) eu-central-1** and open **Amazon Bedrock › Model access**. Request access to Claude Opus 5.5.
2. Check the EU inference profile ID in **Bedrock › Cross-region inference**. At the time of writing it is `eu.anthropic.claude-opus-5-5`. EU profiles route only between AWS regions in the EU. Do not use `global.` profiles, which can route anywhere.
3. Create an IAM user or role limited to the model:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
       "Resource": [
         "arn:aws:bedrock:eu-*:*:inference-profile/eu.anthropic.claude-opus-5-5",
         "arn:aws:bedrock:eu-*::foundation-model/anthropic.claude-opus-5-5"
       ]
     }]
   }
   ```

   You can also add an SCP or a `aws:RequestedRegion` condition that denies non-EU regions for the whole account.
4. Configure Sourcewise:

   ```bash
   CLAUDE_PROVIDER=bedrock
   AWS_REGION=eu-central-1
   CLAUDE_MODEL=eu.anthropic.claude-opus-5-5
   AWS_ACCESS_KEY_ID=…        # or an instance role / AWS profile
   AWS_SECRET_ACCESS_KEY=…
   ```

5. Turn off Bedrock model invocation logging, or point it at an EU bucket you control. AWS's DPA covers Bedrock. AWS states that Bedrock doesn't store or use prompts to train models.

### Option B: Google Vertex AI, EU multi-region

1. In a Google Cloud project, enable the **Vertex AI API** and enable Claude Opus 5.5 in **Model Garden**.
2. Use the `eu` multi-region endpoint (`aiplatform.eu.rep.googleapis.com`). Requests are processed in EU regions only. Newer Claude models are not offered on single-region endpoints, and `global` can route anywhere. Multi-region endpoints cost about 10 % more than global ones.
3. Create a service account with the **Vertex AI User** role and give the server its key file, or use workload identity.
4. Optionally add the organization policy `constraints/gcp.resourceLocations` set to `in:eu-locations`.
5. Configure Sourcewise:

   ```bash
   CLAUDE_PROVIDER=vertex
   ANTHROPIC_VERTEX_PROJECT_ID=my-project
   CLOUD_ML_REGION=eu
   GOOGLE_APPLICATION_CREDENTIALS=/app/state/gcp-key.json
   ```

Model availability by region changes often. Before going live, check the current Bedrock regional availability page or Vertex Model Garden for the model you use.

**Refusals.** On the Claude API, Sourcewise uses server-side refusal fallbacks. Bedrock and Vertex don't accept that parameter, so it is switched off there. A refused request becomes a declined draft for the reviewer. You can also set `CLAUDE_FALLBACK_MODEL` to an EU-available model; the SDK will then retry refusals on it.

## 2. Prepare the server

Any small VM works; 2 vCPU and 4 GB RAM is plenty for thousands of documents. Example with a Hetzner Cloud CX22 in Falkenstein:

```bash
# as root on a fresh Ubuntu 24.04 server
apt-get update && apt-get install -y docker.io docker-compose-v2 ufw
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
adduser --disabled-password sourcewise && usermod -aG docker sourcewise
```

Point a DNS record (for example `kb.example.de`) at the server.

## 3. Configure and start

```bash
su - sourcewise
git clone https://github.com/pashaborj1993-byte/sourcewise.git && cd sourcewise
cp .env.example .env
```

Edit `.env`:

```bash
DOMAIN=kb.example.de
DATA_RESIDENCY=eu
RETENTION_DAYS=90                      # how long questions and answers are kept
ADMIN_TOKEN=$(openssl rand -hex 32)    # paste the value, not the command
AUDIT_HMAC_KEY=$(openssl rand -hex 32) # store a copy outside the server, e.g. in a password manager
# plus the provider settings from step 1
```

Put your documents in `data/docs/` and start:

```bash
docker compose -f docker-compose.yml -f deploy/docker-compose.eu.yml up -d --build
docker compose logs -f sourcewise
```

The overlay adds HTTPS through Caddy, enforces `DATA_RESIDENCY=eu`, refuses to start if the audit log fails verification, and sets a 90-day default retention. Check the result:

```bash
curl -s https://kb.example.de/api/health | jq .compliance
# { "residency": "eu", "provider": "bedrock", "region": "eu-central-1", "retentionDays": 90 }
```

Sourcewise has no login of its own yet. Put it behind your SSO, a VPN, or at least Caddy `basic_auth`, before giving the URL to staff.

## 4. Backups and anchoring the audit log

Everything that changes lives in the `sourcewise-data` volume: `reviews.json`, `audit.jsonl` and the index. Back it up nightly with encryption, for example with restic to EU object storage:

```bash
restic -r s3:https://fsn1.your-objectstorage.com/sourcewise-backup backup /var/lib/docker/volumes/sourcewise_sourcewise-data
```

Keep backups no longer than `RETENTION_DAYS` plus a short margin, or deleted drafts live on in old backups. Document that period in your records of processing.

To make the audit trail tamper-evident beyond the server itself, export it regularly to write-once storage. OVHcloud Object Storage supports S3 Object Lock (WORM):

```bash
# daily, e.g. from cron
curl -sf -H "Authorization: Bearer $ADMIN_TOKEN" \
  "https://kb.example.de/api/audit/export?from=$(date -d yesterday +%F)T00:00:00Z&to=$(date +%F)T00:00:00Z&actor=cron" \
  -o audit-$(date -d yesterday +%F).jsonl
aws s3 cp audit-*.jsonl s3://sourcewise-audit/ --endpoint-url https://s3.gra.io.cloud.ovh.net
```

Each export answers with an `X-Audit-Head` header, the hash of its last entry. Writing that value somewhere else as well (a ticket, an email to the DPO, a WORM bucket) pins the log's state at that time. Anyone changing older entries later can no longer produce the same head. See [compliance.md](compliance.md) for verification.

## 5. Checklist before go-live

- [ ] `/api/health` shows `"residency": "eu"` and the expected provider and region
- [ ] DPAs signed with the hosting provider and with AWS or Google
- [ ] Bedrock invocation logging off, or writing to an EU bucket you control
- [ ] `ADMIN_TOKEN` and `AUDIT_HMAC_KEY` set, with the key stored outside the server
- [ ] Access restricted with SSO, VPN or basic auth
- [ ] `RETENTION_DAYS` set and matching your records of processing
- [ ] Nightly encrypted backups to EU storage, with a matching backup retention
- [ ] Daily audit export to WORM storage, and a verification run tested with `npm run audit:verify`
- [ ] Staff told, in the privacy notice, that questions are stored for review for `RETENTION_DAYS` days
