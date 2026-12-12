#!/usr/bin/env bash
# Deploy the hosted translation proxy and the website to one Compute Engine VM
# with a persistent disk (SQLite needs a real disk and a single writer - Cloud
# Storage volumes don't lock and lose concurrent writes). Caddy on the VM serves HTTPS.
# Prerequisites and secrets: server/README.md ("Deploy"). From the repo root:
#   PROJECT=my-gcp-project ZONE=us-central1-a DOMAIN=translucent.example server/deploy/gce.sh
# Re-run to roll out a new build (the VM pulls the new image and restarts).
#
# Testing without a domain: DOMAIN=sslip uses <ip>.sslip.io (a free wildcard DNS
# name for the VM's address; Caddy still gets a real HTTPS certificate), and
# MACHINE_TYPE=e2-micro DISK_TYPE=pd-standard stays inside GCP's always-free
# tier (zones in us-central1, us-west1 or us-east1). Switch to a real domain
# later: point its A record at the IP, then re-run with DOMAIN=<it>.
set -euo pipefail

: "${PROJECT:?set PROJECT (GCP project id)}"
: "${ZONE:=us-central1-a}"
: "${DOMAIN:?set DOMAIN: a DNS name pointing at the static IP of the VM, or sslip for a free test name}"
: "${MACHINE_TYPE:=e2-small}"
: "${DISK_TYPE:=pd-balanced}"
REGION="${ZONE%-*}"
VM=ast-proxy
DISK=ast-proxy-data
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/ast/ast-proxy:$(git rev-parse --short HEAD)"

gcloud config set project "$PROJECT" >/dev/null
gcloud services enable compute.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com \
  secretmanager.googleapis.com iam.googleapis.com

# 1. Build the image with Cloud Build (no local Docker needed; .gcloudignore keeps .env out).
gcloud artifacts repositories describe ast --location "$REGION" >/dev/null 2>&1 ||
  gcloud artifacts repositories create ast --repository-format docker --location "$REGION"
gcloud builds submit . --config server/deploy/cloudbuild.yaml --substitutions "_IMAGE=${IMAGE}"

# 2. A dedicated service account with only what the VM needs: read the ast-*
#    secrets and pull the image (not the broad default compute account).
SA="ast-proxy@${PROJECT}.iam.gserviceaccount.com"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 ||
  gcloud iam service-accounts create ast-proxy --display-name "ast-proxy VM"
for secret in ast-anthropic-key ast-anthropic-base-url ast-deepl-key ast-stripe-secret ast-stripe-webhook ast-stripe-price-standard ast-stripe-price-premium ast-stripe-portal ast-resend-key ast-mail-from ast-admin-token; do
  gcloud secrets add-iam-policy-binding "$secret" --member "serviceAccount:${SA}" --role roles/secretmanager.secretAccessor >/dev/null
done
# Optional secret: sign-in email over SMTP.
if gcloud secrets describe ast-smtp-url >/dev/null 2>&1; then
  gcloud secrets add-iam-policy-binding ast-smtp-url --member "serviceAccount:${SA}" --role roles/secretmanager.secretAccessor >/dev/null
fi
gcloud artifacts repositories add-iam-policy-binding ast --location "$REGION" --member "serviceAccount:${SA}" --role roles/artifactregistry.reader >/dev/null
# The VM's agents write its logs to Cloud Logging (and nothing else project-wide).
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:${SA}" --role roles/logging.logWriter --condition=None >/dev/null

# 3. Static IP, persistent disk, firewall (first run only).
gcloud compute addresses describe "$VM" --region "$REGION" >/dev/null 2>&1 ||
  gcloud compute addresses create "$VM" --region "$REGION"
IP=$(gcloud compute addresses describe "$VM" --region "$REGION" --format 'value(address)')
if [ "$DOMAIN" = sslip ]; then DOMAIN="${IP//./-}.sslip.io"; fi
gcloud compute disks describe "$DISK" --zone "$ZONE" >/dev/null 2>&1 ||
  gcloud compute disks create "$DISK" --zone "$ZONE" --size 10GB --type "$DISK_TYPE"
gcloud compute firewall-rules describe ast-proxy-web >/dev/null 2>&1 ||
  gcloud compute firewall-rules create ast-proxy-web --allow tcp:80,tcp:443 --target-tags ast-proxy

# 4. The VM: Debian + Docker; the startup script mounts the disk, writes the env
#    file from Secret Manager and (re)starts the stack with the current image.
METADATA="image=${IMAGE},domain=${DOMAIN}"
if gcloud compute instances describe "$VM" --zone "$ZONE" >/dev/null 2>&1; then
  gcloud compute instances add-metadata "$VM" --zone "$ZONE" --metadata "$METADATA" \
    --metadata-from-file startup-script=server/deploy/startup.sh,compose=server/deploy/docker-compose.yml,caddyfile=server/deploy/Caddyfile
  gcloud compute ssh "$VM" --zone "$ZONE" --command 'sudo google_metadata_script_runner startup'
else
  gcloud compute instances create "$VM" --zone "$ZONE" --machine-type "$MACHINE_TYPE" \
    --image-family debian-12 --image-project debian-cloud --boot-disk-type "$DISK_TYPE" \
    --address "$IP" --tags ast-proxy \
    --disk "name=${DISK},device-name=data,mode=rw,auto-delete=no" \
    --service-account "$SA" --scopes cloud-platform \
    --metadata "$METADATA" \
    --metadata-from-file startup-script=server/deploy/startup.sh,compose=server/deploy/docker-compose.yml,caddyfile=server/deploy/Caddyfile
fi

case "$DOMAIN" in
  *.sslip.io) echo "Site: https://${DOMAIN} (no DNS needed; the first visit can take a minute while Caddy gets the certificate)" ;;
  *) echo "Point ${DOMAIN} (A record) at ${IP}, then open https://${DOMAIN}" ;;
esac
echo "Stripe webhook endpoint: https://${DOMAIN}/v1/stripe/webhook"
