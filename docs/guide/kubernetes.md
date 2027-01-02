# Kubernetes clusters

Connect a cluster, and agents find what is wrong in it: which pods crash and why, and which Helm release or Flux source that leads to. They restart, apply or delete something only as far as you allow. Loft has no view of the cluster for yourself.

## Connect a cluster

It needs Kubernetes 1.27 or newer, and a token of a ServiceAccount.

1. Apply one of the [manifests below](#manifests) to the cluster. Start with the one that reads.
2. Print its token:

   ```sh
   kubectl -n loft get secret loft-reader -o jsonpath='{.data.token}' | base64 -d
   ```

3. In **Connections → Kubernetes**, add a cluster with its address, the token and its CA certificate. The token goes to your [keychain](keychain.md), and agents never see it.

**From a kubeconfig** fills in the form for you. Paste the output of `kubectl config view --raw --flatten`. Loft runs no programs of a kubeconfig and takes no client certificates, so for a cluster that signs in with one of these you still need the token.

- **CA certificate:** leave it empty if the certificate is publicly trusted. Loft always checks the certificate, and has no setting to skip that.
- **Certificate name:** only if the certificate is for another name than the address, as with a tunnel.
- **Connects through:** an [SSH host](environments.md#ssh-hosts), with its jump hosts, for a cluster that Loft can't reach directly.

Open the cluster to see whether it answers, whose the token is, and what it may do. If it doesn't work, the status says why: it can't be reached, its certificate isn't trusted, the token was refused, or rights are missing.

## What agents may do

Reading is open to them wherever the cluster is [on](equipment.md#on-on-demand-off). They ask before they

- restart or scale a workload,
- have Flux reconcile, suspend or resume something,
- apply manifests,
- run a command in a container,
- delete something.

**Before an apply, you see the difference** that the cluster itself worked out, for all manifests at once. Loft applies exactly that. If somebody changes one of these resources before you answer, it isn't applied, and the agent has to look again. Fields that somebody else has set are only taken over if the request says so.

**What Flux manages** is better changed in its Git repository, as Flux undoes anything else. Agents are told where that is. If you want it in the cluster all the same, only you can allow it.

**Permissions…**, in the menu of the cluster, allows or forbids something for all of it. With **For longer…** on a request, you allow it for that resource.

**The strongest limit is the token.** If agents should only look, give Loft the one that reads.

## Secrets

Agents see that a Secret exists, which keys it has, and how long the values are, never the values. Loft hides them in every answer, difference and error.

Neither manifest lets Loft read Secrets. Two things still get to them:

- **A command in a container** sees what the container sees. Leave `pods/exec` out of the role if agents don't need it.
- **Logs and ConfigMaps** are shown as they are. Anything that your programs print there, agents can read.

## Waiting for something

An agent can wait for a rollout to end, for something to become ready, or for a failure. Loft watches it, and wakes the thread once it's so and has stayed so for a while. You find what a thread waits for, and can end it, where the thread shows what will wake it.

## Manifests

Both make a namespace `loft`, a ServiceAccount, and a token that doesn't expire. Delete the Secret to end the token. Add your own custom resources to the list of groups, and take out those you don't have.

### To read

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: loft
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: loft-reader
  namespace: loft
---
apiVersion: v1
kind: Secret
type: kubernetes.io/service-account-token
metadata:
  name: loft-reader
  namespace: loft
  annotations:
    kubernetes.io/service-account.name: loft-reader
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: loft-reader
rules:
  - apiGroups: [""]
    resources:
      [
        configmaps,
        endpoints,
        events,
        limitranges,
        namespaces,
        nodes,
        persistentvolumeclaims,
        persistentvolumes,
        pods,
        pods/log,
        replicationcontrollers,
        resourcequotas,
        serviceaccounts,
        services,
      ]
    verbs: [get, list, watch]
  - apiGroups:
      [
        admissionregistration.k8s.io,
        apiextensions.k8s.io,
        apiregistration.k8s.io,
        apps,
        autoscaling,
        batch,
        discovery.k8s.io,
        events.k8s.io,
        gateway.networking.k8s.io,
        metrics.k8s.io,
        networking.k8s.io,
        policy,
        scheduling.k8s.io,
        storage.k8s.io,
      ]
    resources: ["*"]
    verbs: [get, list, watch]
  # Custom resources. Add the groups of your own, and take out those that you don't have.
  - apiGroups:
      [
        helm.toolkit.fluxcd.io,
        image.toolkit.fluxcd.io,
        kustomize.toolkit.fluxcd.io,
        notification.toolkit.fluxcd.io,
        source.toolkit.fluxcd.io,
        source.extensions.fluxcd.io,
        acme.cert-manager.io,
        cert-manager.io,
        externaldns.k8s.io,
        monitoring.coreos.com,
        postgresql.cnpg.io,
        traefik.io,
      ]
    resources: ["*"]
    verbs: [get, list, watch]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: loft-reader
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: loft-reader
subjects:
  - kind: ServiceAccount
    name: loft-reader
    namespace: loft
```

### To read and change

Print its token with `loft-operator` instead of `loft-reader`.

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: loft
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: loft-operator
  namespace: loft
---
apiVersion: v1
kind: Secret
type: kubernetes.io/service-account-token
metadata:
  name: loft-operator
  namespace: loft
  annotations:
    kubernetes.io/service-account.name: loft-operator
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: loft-operator
rules:
  - apiGroups: [""]
    resources:
      [
        configmaps,
        endpoints,
        events,
        limitranges,
        namespaces,
        nodes,
        persistentvolumeclaims,
        persistentvolumes,
        pods,
        pods/log,
        replicationcontrollers,
        resourcequotas,
        serviceaccounts,
        services,
      ]
    verbs: [get, list, watch]
  - apiGroups:
      [
        admissionregistration.k8s.io,
        apiextensions.k8s.io,
        apiregistration.k8s.io,
        apps,
        autoscaling,
        batch,
        discovery.k8s.io,
        events.k8s.io,
        gateway.networking.k8s.io,
        metrics.k8s.io,
        networking.k8s.io,
        policy,
        scheduling.k8s.io,
        storage.k8s.io,
      ]
    resources: ["*"]
    verbs: [get, list, watch]
  # Custom resources. Add the groups of your own, and take out those that you don't have.
  - apiGroups:
      [
        helm.toolkit.fluxcd.io,
        image.toolkit.fluxcd.io,
        kustomize.toolkit.fluxcd.io,
        notification.toolkit.fluxcd.io,
        source.toolkit.fluxcd.io,
        source.extensions.fluxcd.io,
        acme.cert-manager.io,
        cert-manager.io,
        externaldns.k8s.io,
        monitoring.coreos.com,
        postgresql.cnpg.io,
        traefik.io,
      ]
    resources: ["*"]
    verbs: [get, list, watch]
  - apiGroups: [""]
    resources: [configmaps, persistentvolumeclaims, pods, services]
    verbs: [create, patch, delete]
  - apiGroups: [apps, autoscaling, batch, networking.k8s.io, policy]
    resources:
      [
        cronjobs,
        daemonsets,
        deployments,
        horizontalpodautoscalers,
        ingresses,
        jobs,
        networkpolicies,
        poddisruptionbudgets,
        statefulsets,
      ]
    verbs: [create, patch, delete]
  - apiGroups: [apps]
    resources: [deployments/scale, statefulsets/scale]
    verbs: [get, patch]
  # Reconcile, suspend and resume.
  - apiGroups: [helm.toolkit.fluxcd.io, kustomize.toolkit.fluxcd.io, source.toolkit.fluxcd.io]
    resources: ["*"]
    verbs: [patch]
  # Commands in containers. Whoever may run them gets to all that a container has, Secrets too. Leave it out if agents don't need it.
  - apiGroups: [""]
    resources: [pods/exec]
    verbs: [create, get]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: loft-operator
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: loft-operator
subjects:
  - kind: ServiceAccount
    name: loft-operator
    namespace: loft
```
