#!/usr/bin/env bash
# Read-only Cloud Shell inventory. Keep every gcloud call scoped to NetPositive.
set -euo pipefail
project=netpositive-54308
gcloud projects describe "$project" --format='table(projectId,name,lifecycleState)'
gcloud billing projects describe "$project" --format='table(projectId,billingEnabled)'
compute=$(gcloud services list --enabled --project="$project" --filter='config.name=compute.googleapis.com' --format='value(config.name)')
if [[ "$compute" == compute.googleapis.com ]]; then
  gcloud compute instances list --project="$project" --quiet --format='table(name,zone.basename(),machineType.basename(),status)'
  gcloud compute disks list --project="$project" --quiet --format='table(name,zone.basename(),type.basename(),sizeGb)'
else
  echo 'Compute Engine API is disabled in this project.'
fi
echo 'Free Tier usage is shared across the billing account. Check the billing report across projects before quoting the final cost.'
