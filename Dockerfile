# Stage 1: Install all dependencies, compile shared contracts, and build the NestJS app.
FROM node:22-alpine AS builder
WORKDIR /app

# Copy manifests and the local contracts package first so npm ci can link and build @linkcraft/contracts.
COPY package.json package-lock.json ./
COPY contracts ./contracts

# Installs dependencies and triggers postinstall (which compiles contracts/ into contracts/dist/).
RUN npm ci

# Copy TypeScript/Nest config and application source, then compile NestJS into dist/.
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

# Stage 2: Lean production image with only production dependencies and compiled artifacts.
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Copy manifests and prebuilt contracts; --ignore-scripts skips postinstall since contracts/dist is already built.
COPY package.json package-lock.json ./
COPY --from=builder /app/contracts/package.json ./contracts/package.json
COPY --from=builder /app/contracts/dist ./contracts/dist
RUN npm ci --omit=dev --ignore-scripts

# Copy compiled NestJS output from the builder stage.
COPY --from=builder /app/dist ./dist

CMD ["node", "dist/src/main.js"]
