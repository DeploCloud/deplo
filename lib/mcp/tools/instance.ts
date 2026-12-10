import * as z from "zod";
import { tool, type McpToolDef } from "./tool-def";

export const INSTANCE: McpToolDef[] = [
  tool({
    name: "get_instance",
    title: "Read this Deplo's own settings",
    description:
      "The panel's address, version, log range, history kept, App address zone, brand (graphql_mutate updateInstanceBranding sets it) and what Update installs: the newest release or an update stop, with why.",
    group: "Instance",
    requires: "instanceAdmin",
    readOnly: true,
    idempotent: true,
    input: z.object({}),
    query: /* GraphQL */ `
      query McpInstance {
        instanceSettings {
          version
          panelUrl
          panelUrlSource
          storedPanelUrl
          panelFallbackUrl
          logMaxDays
          deploymentsKept
          activityKeepDays
          deploHostName
          deploHostIp
          generatedDomainZone
          email {
            provider
            smtpHost
            smtpPort
            smtpUser
            secretSet
          }
          branding {
            name
            customName
            logoLight
            logoDark
            icon
            senderName
            senderAddress
            supportUrl
            privacyUrl
            termsUrl
            poweredBy
            docsLinks
            whiteLabeled
          }
        }
        updateInfo {
          current
          latest
          updateAvailable
          next
          nextIsStop
          stop {
            version
            reason
            waiting
          }
          securityFix
          manualUpdate
          publishedAt
          url
          checkedAt
          canary
          error
          lastRefusedUpdate {
            version
            reason
            at
          }
          automatic {
            enabled
            blockedBy
            hour
            timezone
            installsAt
            nextCheckAt
            heldReason
            postponedUntil
            postponedBy
          }
        }
      }
    `,
  }),
  tool({
    name: "read_update_log",
    title: "Read Deplo's update log",
    description:
      "Every update of Deplo in the last 90 days: from and to which version, who or what started it, and how it ended.",
    group: "Instance",
    requires: "instanceAdmin",
    readOnly: true,
    idempotent: true,
    input: z.object({}),
    query: /* GraphQL */ `
      query McpUpdateLog {
        deploUpdateLog {
          id
          trigger
          outcome
          fromVersion
          toVersion
          actor
          reason
          at
          finishedAt
        }
      }
    `,
  }),
];
