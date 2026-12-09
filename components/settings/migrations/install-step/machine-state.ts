export interface Unreachable {
  status: string;
  message: string;
}

export interface PendingMachine {
  serverId: string;
  name: string;
  installCommand: string;
  address: string;
}
