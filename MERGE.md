# Merge notes
git fetch upstream
git switch main && git merge --ff-only upstream/main && git push origin main
git switch production && git merge main && git push origin production
docker compose up -d --build
