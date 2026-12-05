<script setup>
import { tr } from '../i18n/index.js'

import { computed } from 'vue'
import { nativeEvidence, serviceLabel } from '@/utils/serviceDetection'
import ServiceProducts from './ServiceProducts.vue'
const props = defineProps({
  service: { type: String, default: null },
  data: { type: Object, default: null },
  products: { type: Array, default: () => [] },
  identification: { type: Object, default: null },
  productOverflowTooltip: Boolean,
})
const evidence = computed(() => nativeEvidence(props.data))
const incomplete = computed(() => props.data?.service_detection_status === 'incomplete')
</script>

<template>
  <details v-if="service && evidence.length" class="text-xs">
    <summary class="cursor-pointer leading-6"><span class="badge badge-outline badge-sm">{{ serviceLabel(service) }}</span></summary>
    <div class="my-2 min-w-48 space-y-2 rounded-lg border border-base-300 bg-base-200/50 p-3">
      <template v-for="item in evidence" :key="item.module">
        <p v-if="['opcua_pubsub','enip_io'].includes(item.module)">{{ serviceLabel(item.module) }} {{ tr("· 被动接收 ·") }} {{ item.result.confirmation }}{{ tr("；不代表源端口开放。") }}</p>
        <p v-else-if="item.module === 'dns_udp'">{{ tr("DNS UDP 响应码：") }}{{ item.result.response_code }}{{ tr("；事务及来源已校验。") }}</p>
        <p v-else-if="item.module === 'enip_udp'">EtherNet/IP UDP · Vendor {{ item.result.vendor_id }} · {{ item.result.product_name }}</p>
        <p v-else-if="item.module === 'bacnet'">BACnet/IP · Device {{ item.result.device_instance }} · Vendor {{ item.result.vendor_id }}{{ tr("；按来源及接收窗口关联。") }}</p>
        <p v-else-if="item.module === 'ntp'">
          NTP v{{ item.result.version }} · {{ tr("层级") }} {{ item.result.stratum }}
          <span v-if="item.result.kiss_of_death"> · Kiss-o’-Death</span>
        </p>
        <p v-else-if="item.module === 'stun'">
          STUN Binding · {{ item.result.class === 'success' ? tr("成功") : tr("响应码：") + item.result.error_code }}
        </p>
        <p v-else-if="item.module === 'snmp'">SNMPv{{ item.result.version }} · USM</p>
        <p v-else-if="item.module === 'coap'">CoAP · {{ tr("响应码：") }}{{ item.result.response_code }}</p>
        <p v-else-if="['rpcbind', 'rpcbind_udp'].includes(item.module)">RPCbind v{{ item.result.rpcbind_version }} · NULL</p>
        <p v-else-if="item.module === 'mssql'">TDS PRELOGIN · {{ tr("加密模式") }} {{ item.result.encryption_mode }}</p>
        <p v-else-if="item.module === 'sql_browser'">SQL Browser · {{ tr("实例数") }} {{ item.result.instance_count }}</p>
        <p v-else-if="item.module === 'http3'">HTTP/3 · QUIC · ALPN {{ item.result.alpn }}</p>
        <p v-else-if="item.module === 'quic'">QUIC · ALPN {{ item.result.alpn }}</p>
        <p v-else-if="item.module === 'dtls'">DTLS {{ item.result.version }} · {{ tr("证书已验证") }}</p>
        <p v-else-if="item.module === 'tftp'">TFTP · {{ tr("响应码：") }}{{ item.result.error_code }}</p>
        <p v-else-if="item.module === 'elasticsearch_transport'">{{ tr("传输协议版本") }} {{ item.result.transport_version }} · {{ item.result.transport }}</p>
        <p v-else-if="['ldap','ldaps'].includes(item.module)">
          Root DSE · {{ tr("响应码：") }}{{ item.result.result_code }}
        </p>
        <p v-else-if="['amqp','amqps'].includes(item.module)">
          AMQP {{ item.result.protocol_version }} · Connection.Start
        </p>
        <p v-else-if="item.module === 'dns'">{{ tr("DNS TCP 响应码：") }}{{ item.result.response_code }}{{ tr("；响应已通过请求关联校验。") }}</p>
        <p v-else-if="item.module === 'dot'">{{ tr("DNS over TLS 响应码：") }}{{ item.result.response_code }}{{ tr("；已验证证书及 DNS 响应。") }}</p>
        <p v-else-if="item.module === 'doh'">DNS over HTTPS · {{ item.result.path }}{{ tr("；响应码：") }}{{ item.result.dns?.response_code }}{{ tr("；已验证证书及 DNS 响应。") }}</p>
        <p v-else-if="['mqtt','mqtts'].includes(item.module)">MQTT {{ item.result.protocol_version }} · CONNACK {{ item.result.connack_code }}<span v-if="item.result.authentication_required"> {{ tr("· 需要认证") }}</span></p>
        <p v-else-if="item.module === 'modbus'">Modbus · Unit ID {{ item.result.unit_id }}<span v-if="item.result.exception_code"> {{ tr("· 异常码") }} {{ item.result.exception_code }}</span></p>
        <p v-else-if="item.module === 'enip'">EtherNet/IP · Vendor {{ item.result.vendor_id }} · {{ item.result.product_name }}</p>
        <p v-else-if="item.module === 's7'">{{ tr("经典 S7comm · PDU") }} {{ item.result.negotiated_pdu_length }}{{ tr("；仅协商连接。") }}</p>
        <p v-else-if="item.module === 'opcua'">OPC UA TCP · {{ item.result.confirmation }}{{ tr("；未创建应用会话。") }}</p>
        <p v-else>{{ tr("RFB 协议版本：") }}{{ item.result.protocol_version }}{{ tr("。仅确认服务端问候，未进行认证。") }}</p>
      </template>
    </div>
  </details>
  <span v-else-if="['dns','vnc','dot','doh','modbus','enip','s7','opcua','mqtt','mqtts','bacnet','ntp','stun','ldap','ldaps','amqp','amqps','snmp','coap','rpcbind','mssql','sql_browser','http3','quic','dtls','tftp','elasticsearch_transport','opcua_pubsub','enip_io'].includes(service)" class="badge badge-outline badge-sm">{{ serviceLabel(service) }}</span>
  <span v-else-if="service || !incomplete">{{ serviceLabel(service) }}</span>
  <span v-if="incomplete" class="badge badge-warning badge-outline badge-sm">{{ tr("识别未完成") }}</span>
  <ServiceProducts
    v-if="products.length || identification?.jarm?.fingerprint"
    class="mt-1"
    :products="products"
    :identification="identification"
    :product-overflow-tooltip="productOverflowTooltip"
    compact
  />
</template>
