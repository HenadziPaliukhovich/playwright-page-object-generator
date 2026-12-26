# The browser in the image belongs to the Playwright version in package.json: change both together
FROM mcr.microsoft.com/playwright:v1.66.1-noble AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM mcr.microsoft.com/playwright:v1.66.1-noble
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist

# The app accepts requests for "localhost" only, so publish the port on this computer: -p 127.0.0.1:3001:3001
ENV HOST=0.0.0.0 NODE_ENV=production
EXPOSE 3001
USER pwuser
WORKDIR /work
ENTRYPOINT ["node", "/app/dist/cli.js"]
CMD ["ui", "--project", "/work"]
