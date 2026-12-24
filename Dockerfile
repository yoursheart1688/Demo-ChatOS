FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# Keep dev dependencies in the image because the current TypeScript entry points run through tsx.
# CI still performs a clean install, typecheck, tests and widget build before deployment.
COPY package.json package-lock.json ./
RUN npm ci --include=dev && npm cache clean --force

COPY . .
RUN npm run build:widget

USER node
EXPOSE 3000
CMD ["npm", "start"]
