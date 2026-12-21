import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const PAIR_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['pair'],
    summary:
      'Pair a phone or another Whale with the Whale already running here, without restarting it',
    usage:
      'whale pair [--mobile [--relay]] [--address <host>] [--grant-desktop-control] [--rotate] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'mobile',
      'relay',
      'address',
      'grant-desktop-control',
      'rotate'
    ],
    notes: [
      'Asks the Whale running for this profile (desktop app, `whale serve`, or its service) for a pairing offer. Nothing restarts and existing clients stay connected.',
      'Without --mobile it prints an access link for another Whale (Settings → Remote Whale Servers → Add Server). --mobile prints a QR code and link for Whale Mobile.',
      '--address is the host or IP the client should dial, such as a Tailscale address. Without it Whale picks this machine’s default LAN address.',
      'The first network pairing makes a loopback-only Whale listen on every interface, as pairing from the desktop app does. An Whale started on a fixed address (`whale serve --bind`, or an SSH-managed server) keeps it; on loopback, phones pair only through --relay or an --address that forwards to it.',
      'Mobile pairing is LAN-only (same network or tailnet) unless --relay is given; Relay needs this host’s Whale signed in (`whale auth login`).',
      'An unused offer is reused until --rotate replaces it. After Whale restarts it can’t be printed again, so a new one is made and the earlier link keeps working until --rotate. Clients that already paired keep their access.',
      'Use `whale pair devices` to find the device ID and `whale pair revoke <id>` to remove access.',
      "--grant-desktop-control lets Whale drive this machine's desktop (whale computer) for the paired Whale. Off, Whale won't do it for the client; anything with a terminal here can. It applies only to an access link, not to a phone.",
      'Paired clients and phones can’t create offers through Whale, but anything with a terminal here can. Revoking a paired client also revokes links made from terminals it opened.'
    ],
    examples: [
      'whale pair --mobile',
      'whale pair --mobile --address 100.64.1.20',
      'whale pair --address 100.64.1.20',
      'whale pair --mobile --rotate --json'
    ]
  },
  {
    path: ['pair', 'mobile'],
    summary: 'Open Settings → Mobile in Whale desktop to show a phone pairing QR code on screen',
    usage: 'whale pair mobile [target-host] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'target-host'],
    positionalArgs: ['target-host'],
    notes: [
      'Asks the running Whale desktop app to open Settings → Mobile with the chosen host selected and show the QR code on screen.',
      'Pass a saved remote server name or ID as [target-host], or omit it to pair this computer.',
      'Never prints or returns pairing codes, tokens, or QR payloads.'
    ],
    examples: ['whale pair mobile', 'whale pair mobile my-server']
  },
  {
    path: ['pair', 'devices'],
    summary: 'List paired devices and access links on this Whale server',
    usage: 'whale pair devices [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Run as the user running Whale on the server. A paired connection cannot manage access.'
    ]
  },
  {
    path: ['pair', 'revoke'],
    summary: 'Revoke access for a device or access link by ID',
    usage: 'whale pair revoke <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'device-id'],
    positionalArgs: ['device-id'],
    destructive: true,
    notes: [
      'Run as the user running Whale on the server. Use an ID from `whale pair devices`.',
      'Revocation immediately disconnects the device and revokes any links it created.'
    ]
  }
]
