// js/sales-app.js
// Bergantung pada js/db.js (db, UnitConverter, PricingHelper) dan js/master.js (MasterHelper)

function getCurrentDevicePosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Perangkat/browser tidak mendukung GPS."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null
        });
      },
      (err) => {
        let msg = "Gagal mengambil titik GPS perangkat.";
        if (err.code === 1) msg = "Izin lokasi/GPS ditolak. Aktifkan izin lokasi di browser/tablet.";
        else if (err.code === 2) msg = "Sinyal GPS belum tersedia. Coba keluar ruangan atau tunggu sebentar.";
        else if (err.code === 3) msg = "Waktu pengambilan GPS habis. Tekan 'Ambil Lokasi GPS' kembali.";
        reject(new Error(msg));
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });
}

const SalesApp = {
  getDevicePosition: getCurrentDevicePosition,

  async getActiveShift(salesId) {
    const shifts = await db.djo_shifts.where("sales_id").equals(Number(salesId)).toArray();
    return shifts.find((s) => s.status_shift === "aktif") || null;
  },

  async openShift({ sales_id, asisten_nama, vehicle_id, kode_djo, tanggal, km_awal, uang_jalan = 0 }) {
    const existing = await this.getActiveShift(sales_id);
    if (existing) {
      throw new Error(`Masih ada shift DJO aktif (${existing.kode_djo}). Tutup shift tersebut terlebih dahulu.`);
    }

    const cleanAsisten = String(asisten_nama || "").trim();
    const cleanDjo = String(kode_djo || "").trim().toUpperCase();
    const vehId = Number(vehicle_id);

    if (!cleanAsisten) throw new Error("Nama asisten wajib diisi/dipilih.");
    if (!vehId) throw new Error("Mobil/kendaraan wajib dipilih.");
    if (!cleanDjo) throw new Error("DJO wajib dipilih dari dropdown.");

    const vehicle = await db.vehicles.get(vehId);
    if (!vehicle) throw new Error("Data kendaraan tidak ditemukan.");

    const kmStart = Number(km_awal ?? vehicle.km_terakhir ?? 0);
    const uangJalanAwal = Math.max(0, Number(uang_jalan || 0));
    const tgl = tanggal || new Date().toISOString().slice(0, 10);

    const shiftId = await db.djo_shifts.add({
      kode_djo: cleanDjo,
      djo_awal: cleanDjo,
      tanggal: tgl,
      sales_id: Number(sales_id),
      asisten_nama: cleanAsisten,
      vehicle_id: vehId,
      km_awal: kmStart,
      km_akhir: null,
      uang_jalan_awal: uangJalanAwal,
      sisa_uang_jalan: uangJalanAwal,
      status_shift: "aktif",
      riwayat_pindah_jadwal: [],
      opened_at: new Date().toISOString(),
      closed_at: null,
      synced: 0
    });

    return await db.djo_shifts.get(shiftId);
  },

  async createFieldOutlet({
    nama_toko,
    nama_pemilik = "",
    alamat = "",
    tier_harga = "ritel",
    jadwal_hari = "",
    lat = null,
    lng = null,
    sales_id = null,
    kode_djo = ""
  }) {
    const activeKodeDjo = String(kode_djo || "").trim().toUpperCase();
    if (!activeKodeDjo) throw new Error("DJO aktif belum dipilih.");
    if (!String(nama_toko || "").trim()) throw new Error("Nama Toko wajib diisi.");
    if (
      lat === null ||
      lng === null ||
      lat === "" ||
      lng === "" ||
      Number.isNaN(Number(lat)) ||
      Number.isNaN(Number(lng))
    ) {
      throw new Error("Koordinat GPS belum terambil. Tekan 'Ambil Lokasi GPS' terlebih dahulu.");
    }

    const newId = await MasterHelper.saveOutlet({
      nama_toko,
      nama_pemilik,
      alamat,
      tier_harga,
      jadwal_hari,
      kode_djo: activeKodeDjo,
      sales_id: sales_id ? Number(sales_id) : null,
      lat: Number(lat),
      lng: Number(lng),
      status_toko: "aktif"
    });

    return await db.outlets.get(newId);
  },

  async pindahJadwalShift(shiftId, { djo_tujuan, alasan_pindah }) {
    const shift = await db.djo_shifts.get(Number(shiftId));
    if (!shift) throw new Error("Shift tidak ditemukan.");

    const targetDjo = String(djo_tujuan || "").trim().toUpperCase();
    if (!targetDjo) throw new Error("DJO tujuan wajib dipilih.");

    const logItem = {
      waktu: new Date().toISOString(),
      dari_djo: shift.kode_djo,
      ke_djo: targetDjo,
      alasan: String(alasan_pindah || "Penyesuaian rute lapangan").trim()
    };

    const riwayat = Array.isArray(shift.riwayat_pindah_jadwal)
      ? [...shift.riwayat_pindah_jadwal, logItem]
      : [logItem];

    await db.djo_shifts.update(Number(shiftId), {
      kode_djo: targetDjo,
      riwayat_pindah_jadwal: riwayat,
      synced: 0
    });

    return await db.djo_shifts.get(Number(shiftId));
  },

  async pindahJadwalToko({
    shift_id,
    outlet_id,
    sales_id,
    tanggal,
    djo_asal,
    djo_tujuan,
    tanggal_tujuan,
    alasan_pindah
  }) {
    const outlet = await db.outlets.get(Number(outlet_id));
    if (!outlet) throw new Error("Toko tidak ditemukan.");

    return await db.visits.add({
      shift_id: Number(shift_id),
      tanggal: tanggal || new Date().toISOString().slice(0, 10),
      kode_djo: String(djo_asal || outlet.kode_djo || "").toUpperCase(),
      outlet_id: Number(outlet_id),
      sales_id: Number(sales_id),
      status_kunjungan: "pindah_jadwal",
      reason_id: null,
      is_rescheduled: 1,
      djo_asal: String(djo_asal || outlet.kode_djo || "").toUpperCase(),
      djo_tujuan: String(djo_tujuan || "").toUpperCase(),
      tanggal_tujuan: tanggal_tujuan || "",
      catatan: String(alasan_pindah || "Pindah jadwal kunjungan").trim(),
      waktu_kunjungan: new Date().toISOString(),
      synced: 0
    });
  },

  async addLoadingStock({ shift_id, vehicle_id, tanggal, product_id, qtyObj }) {
    const product = await db.products.get(Number(product_id));
    if (!product) throw new Error("Produk tidak ditemukan.");

    const qtyBungkus = UnitConverter.toBungkus(qtyObj, product);
    if (qtyBungkus <= 0) throw new Error("Jumlah loading (bungkus) harus lebih dari 0.");

    return await db.vehicle_stock_movements.add({
      shift_id: Number(shift_id),
      tanggal: tanggal || new Date().toISOString().slice(0, 10),
      vehicle_id: Number(vehicle_id),
      product_id: Number(product_id),
      jenis_mutasi: "loading_awal",
      qty_bungkus: qtyBungkus,
      keterangan: `Loading awal (${UnitConverter.formatLabel(qtyBungkus, product)})`,
      created_at: new Date().toISOString(),
      synced: 0
    });
  },

  async getShiftStockSummary(shiftId) {
    const products = await db.products.where("status_aktif").equals("aktif").toArray();
    const movements = await db.vehicle_stock_movements.where("shift_id").equals(Number(shiftId)).toArray();

    return products.map((prod) => {
      const prodMoves = movements.filter((m) => Number(m.product_id) === Number(prod.id));
      let loadingAwal = 0;
      let returMasuk = 0;
      let terjual = 0;
      let keluarPenggantiRetur = 0;

      for (const m of prodMoves) {
        const q = Number(m.qty_bungkus || 0);
        if (m.jenis_mutasi === "loading_awal") loadingAwal += q;
        else if (m.jenis_mutasi === "retur_masuk_jual") returMasuk += q;
        else if (m.jenis_mutasi === "penjualan") terjual += Math.abs(q);
        else if (m.jenis_mutasi === "retur_keluar_ganti") keluarPenggantiRetur += Math.abs(q);
      }

      const sisaBungkus = loadingAwal + returMasuk - terjual - keluarPenggantiRetur;

      return {
        product: prod,
        loadingAwal,
        returMasuk,
        terjual,
        keluarPenggantiRetur,
        sisaBungkus,
        sisaLabel: UnitConverter.formatLabel(sisaBungkus, prod)
      };
    });
  },

  /**
   * Menyimpan transaksi multi-item dari keranjang:
   * - Mendukung harga per bungkus yang diedit Sales
   * - Mendukung diskon per bungkus (dikalikan qty bungkus & dipotong dari tagihan)
   */
  async recordSale({ shift_id, outlet_id, sales_id, vehicle_id, kode_djo, tanggal, metode_bayar, items, catatan }) {
    const outlet = await db.outlets.get(Number(outlet_id));
    if (!outlet) throw new Error("Toko tidak ditemukan.");
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error("Keranjang transaksi masih kosong. Tambahkan minimal 1 produk.");
    }

    const stockSummary = await this.getShiftStockSummary(shift_id);
    const preparedItems = [];
    const requestedQtyPerProduct = new Map();

    let totalKotor = 0;
    let totalDiskon = 0;
    let totalTagihan = 0;

    for (const raw of items) {
      const prod = await db.products.get(Number(raw.product_id));
      if (!prod) throw new Error("Produk tidak ditemukan.");

      const qtyBungkus = UnitConverter.toBungkus(raw.qtyObj, prod);
      if (qtyBungkus <= 0) {
        throw new Error(`Jumlah bungkus untuk ${prod.nama_produk} harus lebih dari 0.`);
      }

      const hargaDefault = PricingHelper.getHargaPerBungkus(prod, outlet.tier_harga);
      const hargaInput =
        raw.harga_per_bungkus !== undefined && raw.harga_per_bungkus !== null && raw.harga_per_bungkus !== ""
          ? Number(raw.harga_per_bungkus)
          : hargaDefault;
      if (Number.isNaN(hargaInput) || hargaInput < 0) {
        throw new Error(`Harga per bungkus untuk ${prod.nama_produk} tidak boleh negatif.`);
      }

      const diskonPerBungkus = Math.max(0, Number(raw.diskon_per_bungkus || 0));
      if (diskonPerBungkus > hargaInput) {
        throw new Error(
          `Diskon per bungkus (${diskonPerBungkus}) untuk ${prod.nama_produk} melebihi harga per bungkus (${hargaInput}).`
        );
      }

      const prevReq = requestedQtyPerProduct.get(Number(prod.id)) || 0;
      const totalReqProd = prevReq + qtyBungkus;
      requestedQtyPerProduct.set(Number(prod.id), totalReqProd);

      const stokItem = stockSummary.find((s) => Number(s.product.id) === Number(prod.id));
      const sisaTersedia = stokItem ? stokItem.sisaBungkus : 0;
      if (totalReqProd > sisaTersedia) {
        throw new Error(
          `Stok ${prod.nama_produk} tidak cukup (dibutuhkan ${totalReqProd} bks, tersisa ${UnitConverter.formatLabel(sisaTersedia, prod)}).`
        );
      }

      const hargaEfektif = Math.max(0, hargaInput - diskonPerBungkus);
      const subtotalKotor = qtyBungkus * hargaInput;
      const subtotalDiskon = qtyBungkus * diskonPerBungkus;
      const subtotalBersih = qtyBungkus * hargaEfektif;

      totalKotor += subtotalKotor;
      totalDiskon += subtotalDiskon;
      totalTagihan += subtotalBersih;

      preparedItems.push({
        product_id: prod.id,
        sku_kode: prod.sku_kode,
        nama_produk: prod.nama_produk,
        qty_detail: UnitConverter.fromBungkus(qtyBungkus, prod),
        qty_bungkus: qtyBungkus,
        label_qty: UnitConverter.formatLabel(qtyBungkus, prod),
        harga_default: hargaDefault,
        harga_per_bungkus: hargaInput,
        diskon_per_bungkus: diskonPerBungkus,
        harga_efektif: hargaEfektif,
        subtotal_kotor: subtotalKotor,
        subtotal_diskon: subtotalDiskon,
        subtotal: subtotalBersih
      });
    }

    if (preparedItems.length === 0) {
      throw new Error("Keranjang transaksi tidak memiliki item valid.");
    }

    const metode = ["cash", "transfer", "kredit"].includes(metode_bayar) ? metode_bayar : "cash";
    if (metode === "kredit" && !outlet.izinkan_kredit) {
      throw new Error(`Toko ${outlet.nama_toko} tidak diizinkan transaksi kredit.`);
    }

    const tgl = tanggal || new Date().toISOString().slice(0, 10);
    const noNota = `INV-${Date.now()}`;
    const isRescheduled = outlet.kode_djo && kode_djo && outlet.kode_djo !== kode_djo ? 1 : 0;

    return await db.transaction(
      "rw",
      db.visits,
      db.transactions,
      db.vehicle_stock_movements,
      db.outlets,
      async () => {
        const visitId = await db.visits.add({
          shift_id: Number(shift_id),
          tanggal: tgl,
          kode_djo: String(kode_djo || "").toUpperCase(),
          outlet_id: Number(outlet_id),
          sales_id: Number(sales_id),
          status_kunjungan: "effective_call",
          reason_id: null,
          is_rescheduled: isRescheduled,
          djo_asal: outlet.kode_djo || "",
          djo_tujuan: String(kode_djo || "").toUpperCase(),
          catatan: String(catatan || "").trim(),
          waktu_kunjungan: new Date().toISOString(),
          synced: 0
        });

        const txId = await db.transactions.add({
          no_nota: noNota,
          shift_id: Number(shift_id),
          visit_id: visitId,
          tanggal: tgl,
          outlet_id: Number(outlet_id),
          nama_toko: outlet.nama_toko,
          tier_harga: outlet.tier_harga,
          sales_id: Number(sales_id),
          items: preparedItems,
          total_kotor: totalKotor,
          total_diskon: totalDiskon,
          total_tagihan: totalTagihan,
          metode_bayar: metode,
          status_bayar: metode === "kredit" ? "belum_lunas" : "lunas",
          sisa_piutang: metode === "kredit" ? totalTagihan : 0,
          catatan: String(catatan || "").trim(),
          created_at: new Date().toISOString(),
          synced: 0
        });

        for (const item of preparedItems) {
          await db.vehicle_stock_movements.add({
            shift_id: Number(shift_id),
            tanggal: tgl,
            vehicle_id: Number(vehicle_id),
            product_id: Number(item.product_id),
            jenis_mutasi: "penjualan",
            qty_bungkus: -item.qty_bungkus,
            keterangan: `Penjualan ${noNota} (${outlet.nama_toko})`,
            created_at: new Date().toISOString(),
            synced: 0
          });
        }

        if (metode === "kredit") {
          const piutangBaru = Number(outlet.sisa_piutang_aktif || 0) + totalTagihan;
          await db.outlets.update(Number(outlet_id), { sisa_piutang_aktif: piutangBaru });
        }

        return { id: txId, no_nota: noNota, total_tagihan: totalTagihan, total_diskon: totalDiskon };
      }
    );
  },

  async recordReturnExchange({
    shift_id,
    outlet_id,
    sales_id,
    vehicle_id,
    kode_djo,
    tanggal,
    returItem,
    gantiItem,
    kondisi_retur = "bagus",
    metode_selisih = "cash",
    catatan = ""
  }) {
    const outlet = await db.outlets.get(Number(outlet_id));
    if (!outlet) throw new Error("Toko tidak ditemukan.");

    const prodRetur = await db.products.get(Number(returItem.product_id));
    const prodGanti = await db.products.get(Number(gantiItem.product_id));
    if (!prodRetur || !prodGanti) throw new Error("Produk retur atau produk pengganti wajib dipilih.");

    const qtyReturBks = UnitConverter.toBungkus(returItem.qtyObj, prodRetur);
    const qtyGantiBks = UnitConverter.toBungkus(gantiItem.qtyObj, prodGanti);
    if (qtyReturBks <= 0 || qtyGantiBks <= 0) {
      throw new Error("Jumlah barang retur dan barang pengganti harus lebih dari 0.");
    }

    const stockSummary = await this.getShiftStockSummary(shift_id);
    const stokGanti = stockSummary.find((s) => Number(s.product.id) === Number(prodGanti.id));
    const sisaTersedia = stokGanti ? stokGanti.sisaBungkus : 0;
    const efektifTersedia =
      Number(prodRetur.id) === Number(prodGanti.id) && kondisi_retur === "bagus"
        ? sisaTersedia + qtyReturBks
        : sisaTersedia;

    if (qtyGantiBks > efektifTersedia) {
      throw new Error(`Stok barang pengganti (${prodGanti.nama_produk}) tidak mencukupi.`);
    }

    const hargaRetur = PricingHelper.getHargaPerBungkus(prodRetur, outlet.tier_harga);
    const hargaGanti = PricingHelper.getHargaPerBungkus(prodGanti, outlet.tier_harga);
    const nilaiRetur = qtyReturBks * hargaRetur;
    const nilaiGanti = qtyGantiBks * hargaGanti;
    const calc = PricingHelper.hitungSelisihRetur(nilaiRetur, nilaiGanti);

    const tgl = tanggal || new Date().toISOString().slice(0, 10);
    const noRetur = `RTR-${Date.now()}`;

    return await db.transaction("rw", db.returns, db.vehicle_stock_movements, async () => {
      const returId = await db.returns.add({
        no_retur: noRetur,
        shift_id: Number(shift_id),
        visit_id: null,
        tanggal: tgl,
        kode_djo: String(kode_djo || "").toUpperCase(),
        outlet_id: Number(outlet_id),
        nama_toko: outlet.nama_toko,
        sales_id: Number(sales_id),
        kondisi_retur,
        item_retur: {
          product_id: prodRetur.id,
          nama_produk: prodRetur.nama_produk,
          qty_bungkus: qtyReturBks,
          label_qty: UnitConverter.formatLabel(qtyReturBks, prodRetur),
          harga_per_bungkus: hargaRetur,
          nilai: nilaiRetur
        },
        item_pengganti: {
          product_id: prodGanti.id,
          nama_produk: prodGanti.nama_produk,
          qty_bungkus: qtyGantiBks,
          label_qty: UnitConverter.formatLabel(qtyGantiBks, prodGanti),
          harga_per_bungkus: hargaGanti,
          nilai: nilaiGanti
        },
        nilai_retur: calc.nilai_retur,
        nilai_pengganti: calc.nilai_pengganti,
        selisih_nominal: calc.selisih_nominal,
        tipe_selisih: calc.tipe_selisih,
        metode_selisih: calc.tipe_selisih === "impas" ? "impas" : metode_selisih,
        catatan: String(catatan || "").trim(),
        created_at: new Date().toISOString(),
        synced: 0
      });

      if (kondisi_retur === "bagus") {
        await db.vehicle_stock_movements.add({
          shift_id: Number(shift_id),
          tanggal: tgl,
          vehicle_id: Number(vehicle_id),
          product_id: Number(prodRetur.id),
          jenis_mutasi: "retur_masuk_jual",
          qty_bungkus: qtyReturBks,
          keterangan: `Retur masuk layak jual ${noRetur} (${outlet.nama_toko})`,
          created_at: new Date().toISOString(),
          synced: 0
        });
      }

      await db.vehicle_stock_movements.add({
        shift_id: Number(shift_id),
        tanggal: tgl,
        vehicle_id: Number(vehicle_id),
        product_id: Number(prodGanti.id),
        jenis_mutasi: "retur_keluar_ganti",
        qty_bungkus: -qtyGantiBks,
        keterangan: `Barang pengganti retur ${noRetur} (${outlet.nama_toko})`,
        created_at: new Date().toISOString(),
        synced: 0
      });

      return returId;
    });
  },

  async recordDebtPayment({ shift_id, outlet_id, sales_id, tanggal, nominal, metode_terima, catatan }) {
    const outlet = await db.outlets.get(Number(outlet_id));
    if (!outlet) throw new Error("Toko tidak ditemukan.");

    const bayar = Number(nominal || 0);
    if (bayar <= 0) throw new Error("Nominal pembayaran kredit harus lebih dari 0.");

    const piutangSaatIni = Number(outlet.sisa_piutang_aktif || 0);
    const sisaBaru = Math.max(0, piutangSaatIni - bayar);

    return await db.transaction("rw", db.debt_payments, db.outlets, async () => {
      const id = await db.debt_payments.add({
        no_bayar: `PAY-${Date.now()}`,
        shift_id: Number(shift_id),
        transaction_id: null,
        outlet_id: Number(outlet_id),
        nama_toko: outlet.nama_toko,
        sales_id: Number(sales_id),
        tanggal: tanggal || new Date().toISOString().slice(0, 10),
        nominal: bayar,
        metode_terima: metode_terima === "transfer" ? "transfer" : "cash",
        catatan: String(catatan || "").trim(),
        created_at: new Date().toISOString(),
        synced: 0
      });

      await db.outlets.update(Number(outlet_id), { sisa_piutang_aktif: sisaBaru });
      return id;
    });
  },

  async recordNoOrderVisit({ shift_id, outlet_id, sales_id, kode_djo, tanggal, reason_id, catatan }) {
    const outlet = await db.outlets.get(Number(outlet_id));
    const reason = await db.no_order_reasons.get(Number(reason_id));
    if (!outlet || !reason) throw new Error("Toko dan alasan tidak beli wajib dipilih.");

    const isRescheduled = outlet.kode_djo && kode_djo && outlet.kode_djo !== kode_djo ? 1 : 0;

    return await db.visits.add({
      shift_id: Number(shift_id),
      tanggal: tanggal || new Date().toISOString().slice(0, 10),
      kode_djo: String(kode_djo || "").toUpperCase(),
      outlet_id: Number(outlet_id),
      sales_id: Number(sales_id),
      status_kunjungan: "no_order",
      reason_id: Number(reason_id),
      reason_label: reason.label_alasan,
      dihitung_kunjungan_valid: Boolean(reason.dihitung_kunjungan_valid),
      is_rescheduled: isRescheduled,
      djo_asal: outlet.kode_djo || "",
      djo_tujuan: String(kode_djo || "").toUpperCase(),
      catatan: String(catatan || "").trim(),
      waktu_kunjungan: new Date().toISOString(),
      synced: 0
    });
  },

  /**
   * Mencatat biaya operasional: terpakai otomatis dari sisa uang jalan terlebih dahulu
   * sehingga tidak memotong uang hasil penjualan selama uang jalan mencukupi.
   */
  async addExpense({ shift_id, sales_id, tanggal, category_id, nominal, metode_bayar = "cash", keterangan }) {
    const cat = await db.expense_categories.get(Number(category_id));
    const amount = Number(nominal || 0);
    if (!cat || amount <= 0) throw new Error("Kategori biaya dan nominal wajib diisi.");

    return await db.transaction("rw", db.djo_shifts, db.expenses, async () => {
      const shift = await db.djo_shifts.get(Number(shift_id));
      if (!shift) throw new Error("Shift aktif tidak ditemukan.");

      const uangJalanAwal = Number(shift.uang_jalan_awal ?? shift.sisa_uang_jalan ?? 0);
      const existingExpenses = await db.expenses.where("shift_id").equals(Number(shift_id)).toArray();
      const totalTerpakaiSebelumnya = existingExpenses.reduce((acc, e) => acc + Number(e.dari_uang_jalan || 0), 0);
      const sisaUjSaatIni =
        shift.sisa_uang_jalan !== undefined && shift.sisa_uang_jalan !== null
          ? Math.max(0, Number(shift.sisa_uang_jalan))
          : Math.max(0, uangJalanAwal - totalTerpakaiSebelumnya);

      const dariUangJalan = Math.min(amount, sisaUjSaatIni);
      const kelebihanBiaya = Math.max(0, amount - dariUangJalan);
      const sisaUangJalanBaru = Math.max(0, sisaUjSaatIni - dariUangJalan);

      const expId = await db.expenses.add({
        shift_id: Number(shift_id),
        tanggal: tanggal || new Date().toISOString().slice(0, 10),
        sales_id: Number(sales_id),
        category_id: Number(category_id),
        nama_biaya: cat.nama_biaya,
        nominal: amount,
        dari_uang_jalan: dariUangJalan,
        kelebihan_biaya: kelebihanBiaya,
        metode_bayar,
        keterangan: String(keterangan || "").trim(),
        created_at: new Date().toISOString(),
        synced: 0
      });

      await db.djo_shifts.update(Number(shift_id), {
        uang_jalan_awal: uangJalanAwal,
        sisa_uang_jalan: sisaUangJalanBaru,
        synced: 0
      });

      return expId;
    });
  },

  async getShiftReport(shiftId) {
    const shift = await db.djo_shifts.get(Number(shiftId));
    if (!shift) return null;

    const vehicle = await db.vehicles.get(Number(shift.vehicle_id));
    const visits = await db.visits.where("shift_id").equals(Number(shiftId)).toArray();
    const txs = await db.transactions.where("shift_id").equals(Number(shiftId)).toArray();
    const returns = await db.returns.where("shift_id").equals(Number(shiftId)).toArray();
    const allDebtPayments = await db.debt_payments.toArray();
    const debtPayments = allDebtPayments.filter((p) => Number(p.shift_id) === Number(shiftId));
    const expenses = await db.expenses.where("shift_id").equals(Number(shiftId)).toArray();
    const stockSummary = await this.getShiftStockSummary(shiftId);

    const ecCount = visits.filter((v) => v.status_kunjungan === "effective_call").length;
    const noOrderCount = visits.filter((v) => v.status_kunjungan === "no_order").length;
    const pindahJadwalCount = visits.filter(
      (v) => Number(v.is_rescheduled) === 1 || v.status_kunjungan === "pindah_jadwal"
    ).length;

    const omzetCash = txs.filter((t) => t.metode_bayar === "cash").reduce((a, b) => a + Number(b.total_tagihan || 0), 0);
    const omzetTransfer = txs
      .filter((t) => t.metode_bayar === "transfer")
      .reduce((a, b) => a + Number(b.total_tagihan || 0), 0);
    const omzetKredit = txs
      .filter((t) => t.metode_bayar === "kredit")
      .reduce((a, b) => a + Number(b.total_tagihan || 0), 0);
    const totalOmzet = omzetCash + omzetTransfer + omzetKredit;
    const totalDiskonTransaksi = txs.reduce((a, b) => a + Number(b.total_diskon || 0), 0);

    const pelunasanCash = debtPayments
      .filter((p) => p.metode_terima === "cash")
      .reduce((a, b) => a + Number(b.nominal || 0), 0);
    const pelunasanTransfer = debtPayments
      .filter((p) => p.metode_terima === "transfer")
      .reduce((a, b) => a + Number(b.nominal || 0), 0);

    const returBayarTokoCash = returns
      .filter((r) => r.tipe_selisih === "bayar_toko" && r.metode_selisih === "cash")
      .reduce((a, b) => a + Number(b.selisih_nominal || 0), 0);
    const returBayarTokoTransfer = returns
      .filter((r) => r.tipe_selisih === "bayar_toko" && r.metode_selisih === "transfer")
      .reduce((a, b) => a + Number(b.selisih_nominal || 0), 0);
    const returGantiSales = returns
      .filter((r) => r.tipe_selisih === "ganti_sales")
      .reduce((a, b) => a + Number(b.selisih_nominal || 0), 0);

    const uangJalanAwal = Number(shift.uang_jalan_awal ?? shift.sisa_uang_jalan ?? 0);
    let sisaUjBerjalan = uangJalanAwal;
    let totalDariUangJalan = 0;
    let totalPotongKasPenjualan = 0;

    for (const e of expenses) {
      const nom = Number(e.nominal || 0);
      const pakaiUj = Math.min(nom, Math.max(0, sisaUjBerjalan));
      sisaUjBerjalan = Math.max(0, sisaUjBerjalan - pakaiUj);
      totalDariUangJalan += pakaiUj;

      const kelebihanBiaya = Math.max(0, nom - pakaiUj);
      if (e.metode_bayar === "cash") {
        totalPotongKasPenjualan += kelebihanBiaya;
      }
    }

    const sisaUangJalan = Math.max(0, uangJalanAwal - totalDariUangJalan);
    const totalBiayaCash = expenses.filter((e) => e.metode_bayar === "cash").reduce((a, b) => a + Number(b.nominal || 0), 0);
    const totalBiayaAll = expenses.reduce((a, b) => a + Number(b.nominal || 0), 0);

    const wajibSetorTunai =
      omzetCash + pelunasanCash + returBayarTokoCash - totalPotongKasPenjualan - returGantiSales;
    const totalTerverifikasiTransfer = omzetTransfer + pelunasanTransfer + returBayarTokoTransfer;

    return {
      shift,
      vehicle,
      visits,
      txs,
      returns,
      debtPayments,
      expenses,
      stockSummary,
      kpi: { totalKunjungan: visits.length, ecCount, noOrderCount, pindahJadwalCount },
      keuangan: {
        omzetCash,
        omzetTransfer,
        omzetKredit,
        totalOmzet,
        totalDiskonTransaksi,
        pelunasanCash,
        pelunasanTransfer,
        returBayarTokoCash,
        returBayarTokoTransfer,
        returGantiSales,
        uangJalanAwal,
        totalDariUangJalan,
        sisaUangJalan,
        totalPotongKasPenjualan,
        totalBiayaCash,
        totalBiayaAll,
        wajibSetorTunai,
        totalTerverifikasiTransfer
      }
    };
  },

  async closeShift(shiftId, kmAkhir) {
    const shift = await db.djo_shifts.get(Number(shiftId));
    if (!shift) throw new Error("Shift tidak ditemukan.");

    const endKm = Number(kmAkhir || 0);
    if (endKm < Number(shift.km_awal || 0)) {
      throw new Error(`KM Akhir (${endKm}) tidak boleh lebih kecil dari KM Awal (${shift.km_awal}).`);
    }

    await db.transaction("rw", db.djo_shifts, db.vehicles, async () => {
      await db.djo_shifts.update(Number(shiftId), {
        km_akhir: endKm,
        status_shift: "selesai",
        closed_at: new Date().toISOString(),
        synced: 0
      });

      await db.vehicles.update(Number(shift.vehicle_id), { km_terakhir: endKm });
    });
  }
};

window.SalesApp = SalesApp;
